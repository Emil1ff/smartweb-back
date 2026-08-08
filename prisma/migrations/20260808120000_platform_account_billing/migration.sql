CREATE TABLE "PlatformAccountSubscription" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "userId" UUID NOT NULL,
    "planId" UUID NOT NULL,
    "status" "WorkspaceSubscriptionStatus" NOT NULL DEFAULT 'ACTIVE',
    "currentPeriodStart" TIMESTAMP(3),
    "currentPeriodEnd" TIMESTAMP(3),
    "cancelAtPeriodEnd" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PlatformAccountSubscription_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PlatformAccountPayment" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "userId" UUID NOT NULL,
    "subscriptionId" UUID NOT NULL,
    "planId" UUID NOT NULL,
    "providerId" UUID NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "externalPaymentId" TEXT,
    "status" "PaymentTransactionStatus" NOT NULL DEFAULT 'PENDING',
    "amountMinor" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'AZN',
    "simulated" BOOLEAN NOT NULL DEFAULT false,
    "checkoutUrl" TEXT,
    "lastErrorCode" TEXT,
    "succeededAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PlatformAccountPayment_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PlatformAccountSubscription_userId_key" ON "PlatformAccountSubscription"("userId");
CREATE INDEX "PlatformAccountSubscription_planId_status_idx" ON "PlatformAccountSubscription"("planId", "status");
CREATE INDEX "PlatformAccountSubscription_currentPeriodEnd_idx" ON "PlatformAccountSubscription"("currentPeriodEnd");
CREATE UNIQUE INDEX "PlatformAccountPayment_idempotencyKey_key" ON "PlatformAccountPayment"("idempotencyKey");
CREATE UNIQUE INDEX "PlatformAccountPayment_providerId_externalPaymentId_key" ON "PlatformAccountPayment"("providerId", "externalPaymentId");
CREATE INDEX "PlatformAccountPayment_userId_status_createdAt_idx" ON "PlatformAccountPayment"("userId", "status", "createdAt");
CREATE INDEX "PlatformAccountPayment_subscriptionId_idx" ON "PlatformAccountPayment"("subscriptionId");

ALTER TABLE "PlatformAccountSubscription" ADD CONSTRAINT "PlatformAccountSubscription_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PlatformAccountSubscription" ADD CONSTRAINT "PlatformAccountSubscription_planId_fkey" FOREIGN KEY ("planId") REFERENCES "BillingPlan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PlatformAccountPayment" ADD CONSTRAINT "PlatformAccountPayment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PlatformAccountPayment" ADD CONSTRAINT "PlatformAccountPayment_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "PlatformAccountSubscription"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PlatformAccountPayment" ADD CONSTRAINT "PlatformAccountPayment_planId_fkey" FOREIGN KEY ("planId") REFERENCES "BillingPlan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PlatformAccountPayment" ADD CONSTRAINT "PlatformAccountPayment_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "PlatformPaymentProvider"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

INSERT INTO "PlatformAccountSubscription" ("userId", "planId", "status", "currentPeriodStart")
SELECT u."id", p."id", 'ACTIVE'::"WorkspaceSubscriptionStatus", CURRENT_TIMESTAMP
FROM "User" u
CROSS JOIN "BillingPlan" p
WHERE p."code" = 'FREE'
  AND u."deletedAt" IS NULL
ON CONFLICT ("userId") DO NOTHING;
