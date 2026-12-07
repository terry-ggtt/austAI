package dev.austai.backend.common.http;

import java.net.http.*;
import java.nio.ByteBuffer;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.*;
import java.util.concurrent.Flow.Subscription;
import java.util.function.Supplier;

/** Shared bounded transport primitives; platform protocols remain separate. */
public final class SchoolHttpTransport {
    public static final int MAX_BYTES = 2 * 1024 * 1024;

    /**
     * @return client with bounded connection time and no credential-forwarding redirects
     */
    public static HttpClient client() {
        return HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(5))
                .followRedirects(HttpClient.Redirect.NEVER)
                .build();
    }

    /**
     * @param failure sanitized platform error factory
     * @return bounded byte subscriber
     */
    public static HttpResponse.BodySubscriber<byte[]> body(Supplier<RuntimeException> failure) {
        return new LimitedBody(failure);
    }

    private static final class LimitedBody implements HttpResponse.BodySubscriber<byte[]> {
        private final HttpResponse.BodySubscriber<byte[]> delegate =
                HttpResponse.BodySubscribers.ofByteArray();
        private final Supplier<RuntimeException> failure;
        private Subscription subscription;
        private int count;

        /**
         * @param failure platform-specific oversized response error
         */
        private LimitedBody(Supplier<RuntimeException> failure) {
            this.failure = failure;
        }

        /**
         * @return response completion
         */
        public CompletionStage<byte[]> getBody() {
            return delegate.getBody();
        }

        /**
         * @param value incoming subscription
         */
        public void onSubscribe(Subscription value) {
            subscription = value;
            delegate.onSubscribe(value);
        }

        /**
         * @param buffers bytes checked before buffering
         */
        public void onNext(List<ByteBuffer> buffers) {
            long size = buffers.stream().mapToLong(ByteBuffer::remaining).sum();
            if (size > MAX_BYTES - count) {
                subscription.cancel();
                delegate.onError(failure.get());
                return;
            }
            count += (int) size;
            delegate.onNext(buffers);
        }

        /**
         * @param error upstream failure
         */
        public void onError(Throwable error) {
            delegate.onError(error);
        }

        /** Completes delivery. */
        public void onComplete() {
            delegate.onComplete();
        }
    }
}
