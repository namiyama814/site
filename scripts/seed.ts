import { portfolio } from "../site/src/data/portfolio";
import { contentSchema } from "../packages/content/src/index";
import { writeFileSync } from "node:fs";
const data = JSON.stringify(contentSchema.parse(portfolio)).replaceAll(
  "'",
  "''",
);
writeFileSync(
  process.argv[2] ?? "/tmp/portfolio-seed.sql",
  `INSERT OR IGNORE INTO content(id,draft,published,version,published_version) VALUES(1,'${data}','${data}',1,1);\n`,
);
