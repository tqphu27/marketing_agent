-- The contact form asks for the kind of channel and the industry instead of a branch count. Old rows keep theirs.
ALTER TABLE "leads" ALTER COLUMN "branch_count" DROP NOT NULL;
ALTER TABLE "leads" ADD COLUMN "channel_type" TEXT;
ALTER TABLE "leads" ADD COLUMN "industry" TEXT;
