import mongoose from "mongoose";
import { GradeEntry, GradeField } from "../plugins/db/models/grade.models";

async function runMigration() {
  const dbUrl = process.env.DATABASE_URL || "mongodb://localhost:27017/ams";
  console.log(`[Migration] Connecting to database: ${dbUrl}...`);
  await mongoose.connect(dbUrl);

  try {
    const totalEntries = await GradeEntry.countDocuments();
    console.log(`[Migration] Found ${totalEntries} existing GradeEntry records.`);

    if (totalEntries === 0) {
      console.log("[Migration] No grade entries to migrate. Done.");
      return;
    }

    const allEntries = await GradeEntry.find({}).lean();

    // Group entries by grade_field
    const fieldMap = new Map<string, Array<{
      user: mongoose.Types.ObjectId;
      mark: number;
      is_absent: boolean;
      remarks?: string;
      updated_at?: Date;
    }>>();

    for (const entry of allEntries as any[]) {
      const fieldId = String(entry.grade_field);
      if (!fieldMap.has(fieldId)) {
        fieldMap.set(fieldId, []);
      }
      fieldMap.get(fieldId)!.push({
        user: new mongoose.Types.ObjectId(String(entry.user)),
        mark: Number(entry.mark) || 0,
        is_absent: Boolean(entry.is_absent),
        remarks: entry.remarks || "",
        updated_at: entry.updated_at ? new Date(entry.updated_at) : new Date(),
      });
    }

    console.log(`[Migration] Migrating entries across ${fieldMap.size} unique GradeFields...`);

    let updatedFieldsCount = 0;
    let migratedEntriesCount = 0;

    for (const [fieldId, entries] of fieldMap.entries()) {
      const field = await GradeField.findById(fieldId);
      if (!field) {
        console.warn(`[Migration] Warning: GradeField ${fieldId} not found. Skipping ${entries.length} orphaned entries.`);
        continue;
      }

      await GradeField.findByIdAndUpdate(fieldId, {
        $set: { entries },
      });

      updatedFieldsCount += 1;
      migratedEntriesCount += entries.length;
    }

    console.log(`\n========================================`);
    console.log(`[Migration Complete]`);
    console.log(`- Total GradeFields Updated: ${updatedFieldsCount}`);
    console.log(`- Total Entries Embedded: ${migratedEntriesCount} / ${totalEntries}`);
    console.log(`========================================\n`);

  } catch (error) {
    console.error("[Migration Error]:", error);
    process.exit(1);
  } finally {
    await mongoose.disconnect();
    console.log("[Migration] Disconnected from database.");
  }
}

runMigration().catch(console.error);
