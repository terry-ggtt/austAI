"""Bounded Redis checkpoints using the installed LangGraph serializer, with no runtime credentials."""
import asyncio
import base64
import json
from time import perf_counter

from langgraph.checkpoint.base import BaseCheckpointSaver, CheckpointTuple
from redis.exceptions import RedisError, WatchError

from app.agent.telemetry import storage_degraded, storage_failure


class RedisCheckpoints(BaseCheckpointSaver):
    def __init__(self, redis, ttl=900):
        """Bind redis's async client and ttl seconds; runtime dependencies are never serialized."""
        super().__init__()
        self.redis, self.ttl = redis, ttl

    def key(self, config):
        """Return an isolated Redis key from config's server-generated thread ID and checkpoint namespace."""
        from hashlib import sha256
        values = config['configurable']
        identity = values['thread_id'] + ':' + values.get('checkpoint_ns', '')
        return 'aust:checkpoint:' + sha256(identity.encode()).hexdigest()

    def encode(self, value):
        """Serialize value with LangGraph's typed serializer; return an ASCII JSON envelope."""
        kind, data = self.serde.dumps_typed(value)
        return json.dumps([kind, base64.b64encode(data).decode()])

    def decode(self, value):
        """Decode a trusted Redis value written by encode; raise on invalid or tampered serialization."""
        kind, data = json.loads(value)
        return self.serde.loads_typed((kind, base64.b64decode(data)))

    async def aget_tuple(self, config):
        """Read config's latest snapshot and pending writes, returning None after expiry or Redis failure."""
        if storage_degraded():
            return None
        key = self.key(config)
        started = perf_counter()
        try:
            async with asyncio.timeout(0.5):
                saved = await self.redis.get(key)
                if saved is None:
                    return None
                data = self.decode(saved)
                requested = config['configurable'].get('checkpoint_id')
                if requested and requested != data['checkpoint']['id']:
                    return None
                writes = await self.redis.hgetall(key + ':writes:' + data['checkpoint']['id'])
        except (RedisError, TimeoutError):
            storage_failure("checkpoint_read", started)
            return None
        pending = [(task.decode() if isinstance(task, bytes) else task, channel, value)
                   for task, packed in writes.items() for channel, value in self.decode(packed)]
        return CheckpointTuple(data['config'], data['checkpoint'], data['metadata'], data['parent'], pending)

    async def aput(self, config, checkpoint, metadata, new_versions):
        """Persist checkpoint/metadata from config with TTL; new_versions is already represented in checkpoint.

        Returns the updated config. Only the latest snapshot is retained to bound session storage.
        """
        # LangGraph adds Runtime (including request-scoped credentials) to configurable.
        # Persist only routing identifiers, never copy the runtime/config object wholesale.
        parent = {'configurable': {k: v for k, v in config['configurable'].items()
                                  if k in {'thread_id', 'checkpoint_ns', 'checkpoint_id'}}}
        updated = {'configurable': {**parent['configurable'], 'checkpoint_id': checkpoint['id']}}
        if storage_degraded():
            return updated
        safe_metadata = {k: v for k, v in metadata.items() if k in {'source', 'step', 'parents'}}
        data = {'config': updated, 'checkpoint': checkpoint, 'metadata': safe_metadata, 'parent': parent}
        started = perf_counter()
        try:
            async with asyncio.timeout(0.5):
                await self.redis.set(self.key(config), self.encode(data), ex=self.ttl)
        except (RedisError, TimeoutError):
            storage_failure("checkpoint_write", started)
        return updated

    async def aput_writes(self, config, writes, task_id, task_path=''):
        """Persist writes for task_id at config checkpoint; task_path is unused by this shallow saver."""
        if storage_degraded():
            return
        key = self.key(config) + ':writes:' + config['configurable']['checkpoint_id']
        started = perf_counter()
        try:
            async with asyncio.timeout(0.5):
                async with self.redis.pipeline(transaction=True) as pipe:
                    pipe.hset(key, task_id, self.encode(list(writes)))
                    pipe.expire(key, self.ttl)
                    await pipe.execute()
        except (RedisError, TimeoutError):
            storage_failure("checkpoint_pending", started)

    async def alist(self, config, *, filter=None, before=None, limit=None):
        """Yield config's latest checkpoint only when metadata filter/before/limit allow it; no global enumeration."""
        if config is None or limit == 0:
            return
        item = await self.aget_tuple(config)
        if item and (not filter or all(item.metadata.get(k) == v for k, v in filter.items())):
            if not before or item.checkpoint['id'] < before['configurable']['checkpoint_id']:
                yield item


class RedisConversations:
    def __init__(self, redis, ttl=900, task_ttl=86400, leave_task_ttl=1800):
        """Share chat, course and leave state through Redis with independent retention in seconds."""
        self.redis, self.ttl, self.task_ttl = redis, ttl, task_ttl
        self.leave_task_ttl = leave_task_ttl

    async def get(self, key):
        """Read a server-derived opaque key; return empty references when absent or expired."""
        if key is None:
            return {}
        from app.agent.conversation import live_snapshot
        short, task = await self.redis.mget("aust:conversation:" + key.hex(), "aust:course-task:" + key.hex())
        return live_snapshot(self._decode_snapshot(short) | self._decode_snapshot(task))

    @staticmethod
    def _decode_snapshot(value):
        """Decode the optional Redis value into a dictionary, raising ValueError on an invalid record."""
        snapshot = json.loads(value) if value else {}
        if not isinstance(snapshot, dict):
            raise ValueError("Invalid conversation snapshot")
        return snapshot

    async def save(self, key, result, *, public, question=None, task_revision=None, leave_task_revision=None):
        """Merge a turn into key with TTL; concurrent writes retry against the newest snapshot.

        Result and question follow the same public/private filtering as the local store.
        task_revision is the caller's observed task version. Raises ValueError on a
        stale edit or sustained contention, leaving the current snapshot intact.
        """
        from app.agent.conversation import Conversations, TASK_FIELDS, task_until
        if key is None:
            return
        from math import ceil
        from time import monotonic, time
        cache_key = 'aust:conversation:' + key.hex()
        task_key = 'aust:course-task:' + key.hex()
        for _ in range(4):
            async with self.redis.pipeline() as transaction:
                try:
                    await transaction.watch(cache_key, task_key)
                    current, stored_task = await transaction.mget(cache_key, task_key)
                    prior_task = self._decode_snapshot(stored_task)
                    local = Conversations(self.ttl, self.task_ttl, self.leave_task_ttl)
                    prior = self._decode_snapshot(current) | prior_task
                    local.items[key] = previous = (monotonic() + self.ttl, prior)
                    saved_leave = local.save(key, result, public=public, question=question, task_revision=task_revision,
                                            leave_task_revision=leave_task_revision)
                    updated = local.items.get(key)
                    if updated is None or updated is previous:
                        return
                    _, snapshot = updated
                    short = {field: value for field, value in snapshot.items() if field not in TASK_FIELDS}
                    task = {field: value for field, value in snapshot.items() if field in TASK_FIELDS}
                    transaction.multi()
                    transaction.set(cache_key, json.dumps(short), ex=self.ttl)
                    if task != prior_task:
                        if task:
                            transaction.set(task_key, json.dumps(task), ex=max(1, ceil(task_until(task) - time())))
                        else:
                            transaction.delete(task_key)
                    await transaction.execute()
                    return saved_leave
                except WatchError:
                    continue
        raise ValueError("Conversation update exceeded contention limit")
