/*
  Warnings:

  - A unique constraint covering the columns `[requestId,bodyHash]` on the table `CachedResponse` will be added. If there are existing duplicate values, this will fail.

*/
-- AlterTable
ALTER TABLE "CachedResponse" ADD COLUMN     "bodyHash" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "CachedResponse_requestId_bodyHash_key" ON "CachedResponse"("requestId", "bodyHash");
