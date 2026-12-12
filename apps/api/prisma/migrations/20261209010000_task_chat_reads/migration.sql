-- CreateTable
CREATE TABLE "task_message_reads" (
    "task_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "read_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "task_message_reads_pkey" PRIMARY KEY ("task_id","user_id")
);
