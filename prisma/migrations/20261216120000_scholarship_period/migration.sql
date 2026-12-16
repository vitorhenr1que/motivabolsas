-- AlterTable
ALTER TABLE `CaptureSettings` ADD COLUMN `activePeriod` VARCHAR(6) NULL,
    ADD COLUMN `activeStarts` DATETIME(3) NULL,
    ADD COLUMN `nextActive` VARCHAR(6) NULL,
    ADD COLUMN `renewalPeriod` VARCHAR(6) NULL,
    ADD COLUMN `renewalStarts` DATETIME(3) NULL;

-- AlterTable
ALTER TABLE `User` ADD COLUMN `scholarshipReview` BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE `Contract` ADD COLUMN `period` VARCHAR(6) NULL;

-- CreateTable
CREATE TABLE `ScholarshipPeriod` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `period` VARCHAR(6) NOT NULL,
    `kind` ENUM('ADMISSION', 'RENEWAL') NOT NULL,
    `confirmedAt` DATETIME(3) NULL,
    `source` VARCHAR(191) NULL,
    `operator` VARCHAR(191) NULL,
    `reason` TEXT NULL,

    INDEX `ScholarshipPeriod_period_confirmedAt_idx`(`period`, `confirmedAt`),
    UNIQUE INDEX `ScholarshipPeriod_userId_period_key`(`userId`, `period`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ScholarshipCharge` (
    `id` VARCHAR(191) NOT NULL,
    `scholarshipId` VARCHAR(191) NOT NULL,
    `openKey` VARCHAR(191) NULL,
    `codigoSolicitacao` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `due` VARCHAR(10) NOT NULL,
    `paidAt` DATETIME(3) NULL,
    `duplicate` BOOLEAN NOT NULL DEFAULT false,

    UNIQUE INDEX `ScholarshipCharge_openKey_key`(`openKey`),
    UNIQUE INDEX `ScholarshipCharge_codigoSolicitacao_key`(`codigoSolicitacao`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `PaymentReview` (
    `codigoSolicitacao` VARCHAR(191) NOT NULL,
    `cpf` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`codigoSolicitacao`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `ScholarshipPeriod` ADD CONSTRAINT `ScholarshipPeriod_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ScholarshipCharge` ADD CONSTRAINT `ScholarshipCharge_scholarshipId_fkey` FOREIGN KEY (`scholarshipId`) REFERENCES `ScholarshipPeriod`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;


-- Do not solicit a second payment while legacy evidence is being reconciled.
UPDATE User SET scholarshipReview = TRUE WHERE currentPayment OR firstPayment OR renovacao > 0;
