-- AlterTable
ALTER TABLE `ScholarshipCharge` ADD COLUMN `resumeRefundAt` DATETIME(3) NULL;

-- CreateTable
CREATE TABLE `ScholarshipRefund` (
    `id` VARCHAR(191) NOT NULL,
    `scholarshipId` VARCHAR(191) NOT NULL,
    `confirmedAt` DATETIME(3) NOT NULL,
    `source` VARCHAR(191) NULL,
    `operator` VARCHAR(191) NULL,
    `reason` TEXT NULL,
    `refundedAt` DATETIME(3) NOT NULL,
    `refundOperator` VARCHAR(191) NULL,
    `refundReason` TEXT NULL,
    `resumedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `ScholarshipRefund_scholarshipId_refundedAt_key`(`scholarshipId`, `refundedAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `ScholarshipRefund` ADD CONSTRAINT `ScholarshipRefund_scholarshipId_fkey` FOREIGN KEY (`scholarshipId`) REFERENCES `ScholarshipPeriod`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
