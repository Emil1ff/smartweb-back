ALTER TABLE "LoginHistory" DROP CONSTRAINT "LoginHistory_userId_fkey";
ALTER TABLE "LoginHistory" ALTER COLUMN "userId" DROP NOT NULL;
ALTER TABLE "LoginHistory"
ADD CONSTRAINT "LoginHistory_userId_fkey"
FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
