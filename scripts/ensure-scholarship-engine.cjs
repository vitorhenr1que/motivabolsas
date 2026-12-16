// Run after prisma migrate deploy on hosts configured with MyISAM as the default.
const { PrismaClient } = require("../src/generated/prisma");
const db = new PrismaClient();
const tables = [
  "User",
  "Contract",
  "CaptureSettings",
  "PaymentPeriod",
  "PaymentReview",
  "ScholarshipPeriod",
  "ScholarshipCharge",
];
const apply = process.argv[2] === "--apply";
async function main() {
  const supported = await db.$queryRaw`SELECT ENGINE FROM information_schema.ENGINES
    WHERE ENGINE='InnoDB' AND SUPPORT IN ('YES', 'DEFAULT')`;
  if (!supported.length) throw Error("InnoDB indisponível");
  const engines =
    await db.$queryRaw`SELECT TABLE_NAME AS tbl, ENGINE AS engine FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE()`;
  for (const table of tables) {
    if (!["MyISAM", "InnoDB"].includes(engines.find((e) => e.tbl === table)?.engine))
      throw Error("Confira a tabela " + table);
  }
  for (const table of tables) {
    if (engines.find((e) => e.tbl === table).engine === "InnoDB") continue;
    console.log(table, apply ? "convertendo" : "conversão pendente");
    if (apply) await db.$executeRawUnsafe("ALTER TABLE `" + table + "` ENGINE=InnoDB, ROW_FORMAT=DYNAMIC");
  }
  const keys =
    await db.$queryRaw`SELECT CONSTRAINT_NAME AS name FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE()`;
  for (const [table, field, parent] of [
    ["ScholarshipPeriod", "userId", "User"],
    ["ScholarshipCharge", "scholarshipId", "ScholarshipPeriod"],
  ]) {
    const name = table + "_" + field + "_fkey";
    if (keys.some((k) => k.name === name)) continue;
    console.log(name, apply ? "criando" : "chave pendente");
    if (apply)
      await db.$executeRawUnsafe(
        "ALTER TABLE `" +
          table +
          "` ADD CONSTRAINT `" +
          name +
          "` FOREIGN KEY (`" +
          field +
          "`) REFERENCES `" +
          parent +
          "` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE",
      );
  }
}
main()
  .catch((err) => {
    console.error(err.code || err.message);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
