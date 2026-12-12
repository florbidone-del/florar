-- CreateTable
CREATE TABLE "Sorteo" (
    "id" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT false,
    "defaultAmount" INTEGER NOT NULL DEFAULT 15000,
    "amountOptions" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "signupDeadline" TEXT,
    "deliveryDate" TEXT,
    "giftType" TEXT NOT NULL DEFAULT 'cualquiera',
    "reminderSentAt" TIMESTAMP(3),
    "announcedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Sorteo_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SorteoTurno" (
    "sorteoId" TEXT NOT NULL,
    "weekday" INTEGER NOT NULL,
    "slotId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "drawnAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SorteoTurno_pkey" PRIMARY KEY ("sorteoId","weekday","slotId")
);

-- CreateTable
CREATE TABLE "SorteoParticipant" (
    "id" TEXT NOT NULL,
    "sorteoId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "weekday" INTEGER NOT NULL,
    "slotId" TEXT NOT NULL,
    "hint" TEXT,
    "amountVote" INTEGER,
    "giveToId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SorteoParticipant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SorteoMessage" (
    "id" TEXT NOT NULL,
    "giverId" TEXT NOT NULL,
    "receiverId" TEXT NOT NULL,
    "fromGiver" BOOLEAN NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SorteoMessage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Sorteo_year_key" ON "Sorteo"("year");

-- CreateIndex
CREATE INDEX "SorteoParticipant_sorteoId_weekday_slotId_idx" ON "SorteoParticipant"("sorteoId", "weekday", "slotId");

-- CreateIndex
CREATE UNIQUE INDEX "SorteoParticipant_sorteoId_studentId_key" ON "SorteoParticipant"("sorteoId", "studentId");

-- CreateIndex
CREATE INDEX "SorteoMessage_giverId_receiverId_createdAt_idx" ON "SorteoMessage"("giverId", "receiverId", "createdAt");

-- AddForeignKey
ALTER TABLE "SorteoTurno" ADD CONSTRAINT "SorteoTurno_sorteoId_fkey" FOREIGN KEY ("sorteoId") REFERENCES "Sorteo"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SorteoParticipant" ADD CONSTRAINT "SorteoParticipant_sorteoId_fkey" FOREIGN KEY ("sorteoId") REFERENCES "Sorteo"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SorteoParticipant" ADD CONSTRAINT "SorteoParticipant_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SorteoMessage" ADD CONSTRAINT "SorteoMessage_giverId_fkey" FOREIGN KEY ("giverId") REFERENCES "SorteoParticipant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SorteoMessage" ADD CONSTRAINT "SorteoMessage_receiverId_fkey" FOREIGN KEY ("receiverId") REFERENCES "SorteoParticipant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

