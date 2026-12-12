-- Las profes también pueden anotarse al amigo invisible (una fila por turno en el que participan),
-- y cualquier persona anotada puede proponer un monto para que se vote en su turno.

-- AlterTable
ALTER TABLE "SorteoParticipant" ALTER COLUMN "studentId" DROP NOT NULL;
ALTER TABLE "SorteoParticipant" ADD COLUMN "profeUsername" TEXT;
ALTER TABLE "SorteoParticipant" ADD COLUMN "amountProposal" INTEGER;

-- CreateIndex
CREATE UNIQUE INDEX "SorteoParticipant_sorteoId_profeUsername_weekday_slotId_key" ON "SorteoParticipant"("sorteoId", "profeUsername", "weekday", "slotId");

-- AddForeignKey
ALTER TABLE "SorteoParticipant" ADD CONSTRAINT "SorteoParticipant_profeUsername_fkey" FOREIGN KEY ("profeUsername") REFERENCES "Admin"("username") ON DELETE CASCADE ON UPDATE CASCADE;
