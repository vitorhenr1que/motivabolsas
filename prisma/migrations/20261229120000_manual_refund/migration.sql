ALTER TABLE `ScholarshipPeriod`
  ADD COLUMN `refundedAt` DATETIME(3) NULL,
  ADD COLUMN `refundOperator` VARCHAR(191) NULL,
  ADD COLUMN `refundReason` TEXT NULL;
