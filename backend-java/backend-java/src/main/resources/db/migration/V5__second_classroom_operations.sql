-- No tokens, passwords, reasons, materials or personal responses are stored here.
CREATE TABLE second_classroom_operations (
 user_id varchar(64) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 request_id uuid NOT NULL,
 activity_id bigint NOT NULL CHECK(activity_id > 0),
 operation varchar(16) NOT NULL CHECK(operation IN ('ENROLL','CANCEL')),
 outcome varchar(16) NOT NULL CHECK(outcome IN ('PENDING','UNKNOWN','ACKNOWLEDGED','REJECTED')),
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,request_id)
);
CREATE UNIQUE INDEX second_classroom_operation_inflight ON second_classroom_operations(user_id,activity_id) WHERE outcome IN ('PENDING','UNKNOWN');
