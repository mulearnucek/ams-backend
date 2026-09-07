import { FastifyRequest, FastifyReply } from "fastify";
import mongoose from "mongoose";
import { GradeEntry, GradeField, GradeSheet } from "@/plugins/db/models/grade.models";
import { User } from "@/plugins/db/models/auth.model";
import { Batch } from "@/plugins/db/models/academics.model";
import { getScopeBatchFilter } from "@/lib/scope";

interface ListGradeEntriesQuery {
  page?: number;
  limit?: number;
  user?: string;
  grade_field?: string;
  is_absent?: boolean;
}

interface GetGradeEntryParams {
  id: string;
}

interface CreateGradeEntryBody {
  _id?: string;
  user: string;
  grade_field: string;
  mark: number;
  is_absent: boolean;
  remarks?: string;
}

interface BulkCreateGradeEntriesBody {
  entries: CreateGradeEntryBody[];
}

interface UpdateGradeEntryParams {
  id: string;
}

interface UpdateGradeEntryBody {
  user?: string;
  grade_field?: string;
  mark?: number;
  is_absent?: boolean;
  remarks?: string;
}

interface DeleteGradeEntryParams {
  id: string;
}

interface GradeEntryMatrixQuery {
  batch?: string;
  subject?: string;
  sheet?: string;
}

interface GradeEntrySummaryQuery {
  batch: string;
}

interface BulkUpsertGradeEntryItem {
  user: string;
  grade_field: string;
  mark: number;
  is_absent: boolean;
  remarks?: string;
}

interface BulkUpsertGradeEntriesBody {
  entries: BulkUpsertGradeEntryItem[];
}

/** Whether `batchId` falls within the requesting user's role-scoped batch access (see @/lib/scope). */
async function isBatchInScope(requester: { _id: unknown; role: string; profile?: unknown }, batchId: string): Promise<boolean> {
  const scopeFilter = getScopeBatchFilter(requester as any);
  const batch = await Batch.exists({ _id: batchId, ...scopeFilter });
  return Boolean(batch);
}

export const listGradeEntriesHandler = async (
  request: FastifyRequest,
  reply: FastifyReply
) => {
  try {
    const { page = 1, limit = 10, grade_field, is_absent } = request.query as ListGradeEntriesQuery;
    let { user } = request.query as ListGradeEntriesQuery;
    const skip = (page - 1) * limit;

    const requester = await User.findById(request.user.id).lean();
    if (!requester) {
      return reply.status(404).send({ status_code: 404, message: "User not found", data: "" });
    }
    const isSelfScoped = (requester as any).role === "student" || (requester as any).role === "parent";
    if ((requester as any).role === "student") {
      user = String(requester._id);
    } else if ((requester as any).role === "parent") {
      const childId = (requester as any).profile?.child;
      if (!childId) {
        return reply.send({
          status_code: 200,
          message: "Grade entries retrieved successfully",
          data: { gradeEntries: [], pagination: { page, limit, total: 0, totalPages: 0 } },
        });
      }
      user = String(childId);
    }

    // Build filter for GradeField
    const fieldFilter: any = {};
    if (grade_field) fieldFilter._id = grade_field;
    if (user) fieldFilter["entries.user"] = user;

    let gradeFields = await GradeField.find(fieldFilter)
      .populate("batch", "name adm_year department")
      .populate("subject", "_id name sem subject_code type total_marks")
      .populate("grade_sheet", "published")
      .lean();

    if (isSelfScoped) {
      gradeFields = gradeFields.filter((gf: any) => gf.published === true || gf.grade_sheet?.published === true);
    }

    const allMatchingEntries: any[] = [];
    for (const field of gradeFields as any[]) {
      for (const entry of (field.entries || [])) {
        if (user && String(entry.user) !== String(user)) continue;
        if (is_absent !== undefined && entry.is_absent !== is_absent) continue;
        allMatchingEntries.push({
          _id: `${field._id}_${entry.user}`,
          user: entry.user,
          grade_field: field,
          mark: entry.mark,
          is_absent: entry.is_absent,
          remarks: entry.remarks,
          updated_at: entry.updated_at,
        });
      }
    }

    const total = allMatchingEntries.length;
    const gradeEntries = allMatchingEntries.slice(skip, skip + limit);

    return reply.send({
      status_code: 200,
      message: "Grade entries retrieved successfully",
      data: {
        gradeEntries,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
        },
      },
    });
  } catch (error) {
    return reply.status(500).send({
      status_code: 500,
      message: "Failed to retrieve grade entries",
      error: error instanceof Error ? error.message : "Unknown error",
    });
  }
};

export const getGradeEntryByIdHandler = async (
  request: FastifyRequest,
  reply: FastifyReply
) => {
  try {
    const { id } = request.params as GetGradeEntryParams;

    const gradeEntry = await GradeEntry.findById(id)
      .populate("user", "first_name last_name email role")
      .populate({
        path: "grade_field",
        populate: [
          { path: "batch", select: "name adm_year department" },
          { path: "subject", select: "_id sem subject_code type" },
        ],
      });

    if (!gradeEntry) {
      return reply.status(404).send({
        status_code: 404,
        message: "Grade entry not found",
        data: "",
      });
    }

    return reply.send({
      status_code: 200,
      message: "Grade entry retrieved successfully",
      data: gradeEntry,
    });
  } catch (error) {
    return reply.status(500).send({
      status_code: 500,
      message: "Failed to retrieve grade entry",
      error: error instanceof Error ? error.message : "Unknown error",
    });
  }
};

export const createGradeEntryHandler = async (
  request: FastifyRequest,
  reply: FastifyReply
) => {
  try {
    const gradeEntryData = request.body as CreateGradeEntryBody;

    // Validate user exists
    const user = await User.findById(gradeEntryData.user);
    if (!user) {
      return reply.status(404).send({
        status_code: 404,
        message: "User not found",
        data: "",
      });
    }

    // Validate grade field exists
    const gradeField = await GradeField.findById(gradeEntryData.grade_field);
    if (!gradeField) {
      return reply.status(404).send({
        status_code: 404,
        message: "Grade field not found",
        data: "",
      });
    }

    // Moderation fields apply their raw value to every student directly
    if (gradeField.type === "moderation") {
      return reply.status(422).send({
        status_code: 422,
        message: "Grade entries are not needed for moderation fields, the field's value applies to every student directly",
        data: "",
      });
    }

    // Validate mark doesn't exceed total_mark
    if (gradeEntryData.mark > gradeField.total_mark!) {
      return reply.status(422).send({
        status_code: 422,
        message: `Mark cannot exceed total mark of ${gradeField.total_mark}`,
        data: "",
      });
    }

    // Check if entry already exists for this user and grade field
    const existingEntry = await GradeEntry.findOne({
      user: gradeEntryData.user,
      grade_field: gradeEntryData.grade_field,
    });

    if (existingEntry) {
      return reply.status(422).send({
        status_code: 422,
        message: "Grade entry already exists for this user and grade field",
        data: "",
      });
    }

    // If absent, set mark to 0
    const entryData = {
      ...gradeEntryData,
      mark: gradeEntryData.is_absent ? 0 : gradeEntryData.mark,
      updated_at: new Date(),
    };

    const gradeEntry = await GradeEntry.create(entryData);

    await GradeField.updateOne(
      { _id: gradeEntryData.grade_field },
      { $pull: { entries: { user: gradeEntryData.user } } }
    );
    await GradeField.updateOne(
      { _id: gradeEntryData.grade_field },
      {
        $push: {
          entries: {
            user: gradeEntryData.user,
            mark: entryData.mark,
            is_absent: entryData.is_absent,
            remarks: entryData.remarks || "",
            updated_at: entryData.updated_at,
          },
        },
      }
    );

    const populatedGradeEntry = await GradeEntry.findById(gradeEntry._id)
      .populate("user", "first_name last_name email role")
      .populate({
        path: "grade_field",
        populate: [
          { path: "batch", select: "name adm_year department" },
          { path: "subject", select: "_id sem subject_code type" },
        ],
      });

    return reply.status(201).send({
      status_code: 201,
      message: "Grade entry created successfully",
      data: populatedGradeEntry,
    });
  } catch (error) {
    return reply.status(500).send({
      status_code: 500,
      message: "Failed to create grade entry",
      error: error instanceof Error ? error.message : "Unknown error",
    });
  }
};

export const bulkCreateGradeEntriesHandler = async (
  request: FastifyRequest,
  reply: FastifyReply
) => {
  try {
    const { entries } = request.body as BulkCreateGradeEntriesBody;

    const results = {
      successful: [] as any[],
      failed: [] as any[],
    };

    // Process each entry
    for (const entryData of entries) {
      try {
        // Validate user exists
        const user = await User.findById(entryData.user);
        if (!user) {
          results.failed.push({
            data: entryData,
            reason: "User not found",
          });
          continue;
        }

        // Validate grade field exists
        const gradeField = await GradeField.findById(entryData.grade_field);
        if (!gradeField) {
          results.failed.push({
            data: entryData,
            reason: "Grade field not found",
          });
          continue;
        }

        // Moderation fields apply their raw value to every student directly
        if (gradeField.type === "moderation") {
          results.failed.push({
            data: entryData,
            reason: "Grade entries are not needed for moderation fields",
          });
          continue;
        }

        // Validate mark doesn't exceed total_mark
        if (entryData.mark > gradeField.total_mark!) {
          results.failed.push({
            data: entryData,
            reason: `Mark cannot exceed total mark of ${gradeField.total_mark}`,
          });
          continue;
        }

        // Check if entry already exists
        const existingEntry = await GradeEntry.findOne({
          user: entryData.user,
          grade_field: entryData.grade_field,
        });

        if (existingEntry) {
          results.failed.push({
            data: entryData,
            reason: "Grade entry already exists",
          });
          continue;
        }

        // If absent, set mark to 0
        const finalData = {
          ...entryData,
          mark: entryData.is_absent ? 0 : entryData.mark,
          updated_at: new Date(),
        };

        const gradeEntry = await GradeEntry.create(finalData);

        await GradeField.updateOne(
          { _id: entryData.grade_field },
          { $pull: { entries: { user: entryData.user } } }
        );
        await GradeField.updateOne(
          { _id: entryData.grade_field },
          {
            $push: {
              entries: {
                user: entryData.user,
                mark: finalData.mark,
                is_absent: finalData.is_absent,
                remarks: finalData.remarks || "",
                updated_at: finalData.updated_at,
              },
            },
          }
        );

        results.successful.push(gradeEntry);
      } catch (error) {
        results.failed.push({
          data: entryData,
          reason: error instanceof Error ? error.message : "Unknown error",
        });
      }
    }

    const statusCode = results.failed.length > 0 ? (results.successful.length > 0 ? 207 : 422) : 201;

    return reply.status(statusCode).send({
      status_code: statusCode,
      message: `Bulk create completed. ${results.successful.length} successful, ${results.failed.length} failed`,
      data: results,
    });
  } catch (error) {
    return reply.status(500).send({
      status_code: 500,
      message: "Failed to bulk create grade entries",
      error: error instanceof Error ? error.message : "Unknown error",
    });
  }
};

export const updateGradeEntryHandler = async (
  request: FastifyRequest,
  reply: FastifyReply
) => {
  try {
    const { id } = request.params as UpdateGradeEntryParams;
    const updateData = request.body as UpdateGradeEntryBody;

    // Check if grade entry exists
    const gradeEntry = await GradeEntry.findById(id);
    if (!gradeEntry) {
      return reply.status(404).send({
        status_code: 404,
        message: "Grade entry not found",
        data: "",
      });
    }

    // Validate user if provided
    if (updateData.user) {
      const user = await User.findById(updateData.user);
      if (!user) {
        return reply.status(404).send({
          status_code: 404,
          message: "User not found",
          data: "",
        });
      }
    }

    // Validate grade field if provided
    let gradeField = await GradeField.findById(gradeEntry.grade_field);
    if (updateData.grade_field) {
      gradeField = await GradeField.findById(updateData.grade_field);
      if (!gradeField) {
        return reply.status(404).send({
          status_code: 404,
          message: "Grade field not found",
          data: "",
        });
      }
    }

    // Moderation fields apply their raw value to every student directly 
    if (gradeField?.type === "moderation") {
      return reply.status(422).send({
        status_code: 422,
        message: "Grade entries are not needed for moderation fields, the field's value applies to every student directly",
        data: "",
      });
    }

    // Validate mark doesn't exceed total_mark
    if (updateData.mark !== undefined && gradeField) {
      if (updateData.mark > gradeField.total_mark!) {
        return reply.status(422).send({
          status_code: 422,
          message: `Mark cannot exceed total mark of ${gradeField.total_mark}`,
          data: "",
        });
      }
    }

    // Check for duplicate if user or grade_field is being updated
    if (updateData.user || updateData.grade_field) {
      const targetUser = updateData.user ?? gradeEntry.user;
      const targetGradeField = updateData.grade_field ?? gradeEntry.grade_field;

      const existingEntry = await GradeEntry.findOne({
        user: targetUser,
        grade_field: targetGradeField,
        _id: { $ne: id },
      });

      if (existingEntry) {
        return reply.status(422).send({
          status_code: 422,
          message: "Grade entry already exists for this user and grade field",
          data: "",
        });
      }
    }

    // If is_absent is set to true, set mark to 0
    if (updateData.is_absent === true) {
      updateData.mark = 0;
    }

    // Update timestamp
    const finalUpdateData = {
      ...updateData,
      updated_at: new Date(),
    };

    const updatedGradeEntry = await GradeEntry.findByIdAndUpdate(id, finalUpdateData, {
      new: true,
      runValidators: true,
    })
      .populate("user", "first_name last_name email role")
      .populate({
        path: "grade_field",
        populate: [
          { path: "batch", select: "name adm_year department" },
          { path: "subject", select: "_id sem subject_code type" },
        ],
      });

    if (updatedGradeEntry) {
      await GradeField.updateOne(
        { _id: updatedGradeEntry.grade_field },
        { $pull: { entries: { user: (updatedGradeEntry.user as any)?._id || updatedGradeEntry.user } } }
      );
      await GradeField.updateOne(
        { _id: updatedGradeEntry.grade_field },
        {
          $push: {
            entries: {
              user: (updatedGradeEntry.user as any)?._id || updatedGradeEntry.user,
              mark: updatedGradeEntry.mark,
              is_absent: updatedGradeEntry.is_absent,
              remarks: updatedGradeEntry.remarks || "",
              updated_at: updatedGradeEntry.updated_at,
            },
          },
        }
      );
    }

    return reply.send({
      status_code: 200,
      message: "Grade entry updated successfully",
      data: updatedGradeEntry,
    });
  } catch (error) {
    return reply.status(500).send({
      status_code: 500,
      message: "Failed to update grade entry",
      error: error instanceof Error ? error.message : "Unknown error",
    });
  }
};

export const deleteGradeEntryHandler = async (
  request: FastifyRequest,
  reply: FastifyReply
) => {
  try {
    const { id } = request.params as DeleteGradeEntryParams;

    const gradeEntry = await GradeEntry.findByIdAndDelete(id);

    if (!gradeEntry) {
      return reply.status(404).send({
        status_code: 404,
        message: "Grade entry not found",
        data: "",
      });
    }

    await GradeField.updateOne(
      { _id: gradeEntry.grade_field },
      { $pull: { entries: { user: gradeEntry.user } } }
    );

    return reply.send({
      status_code: 200,
      message: "Grade entry deleted successfully",
      data: gradeEntry,
    });
  } catch (error) {
    return reply.status(500).send({
      status_code: 500,
      message: "Failed to delete grade entry",
      error: error instanceof Error ? error.message : "Unknown error",
    });
  }
};

// ─── GET /academics/grade-entry/matrix ─────────────────────────────────────────
// Pivots grade fields (columns) x students (rows) x entries for one batch+subject,
// so the teacher grade grid can render from a single fetch instead of N+1 calls.

export const getGradeEntryMatrixHandler = async (
  request: FastifyRequest,
  reply: FastifyReply
) => {
  try {
    let { batch, subject, sheet } = request.query as GradeEntryMatrixQuery;

    const requester = await User.findById(request.user.id);
    if (!requester) {
      return reply.status(404).send({ status_code: 404, message: "User not found", data: "" });
    }

    let gradeSheet = null;
    if (sheet) {
      gradeSheet = await GradeSheet.findById(sheet);
      if (gradeSheet) {
        batch = String(gradeSheet.batch);
        subject = String(gradeSheet.subject);
      }
    } else if (batch && subject) {
      gradeSheet = await GradeSheet.findOne({ batch, subject });
    }

    if (!batch || !subject) {
      return reply.status(400).send({
        status_code: 400,
        message: "Either sheet ID or both batch and subject are required",
        data: "",
      });
    }

    if (requester.role === "student") {
      const studentBatch = String((requester as any).profile?.batch);
      if (studentBatch !== String(batch)) {
        return reply.status(403).send({
          status_code: 403,
          message: "You can only view grades for your own batch",
          data: "",
        });
      }

      if (gradeSheet && !gradeSheet.published) {
        return reply.status(403).send({
          status_code: 403,
          message: "This grade sheet is currently in draft and has not been published.",
          data: "",
        });
      }
    }

    if (requester.role === "parent") {
      const childBatch = String((requester as any).profile?.child?.batch);
      if (childBatch !== String(batch)) {
        return reply.status(403).send({
          status_code: 403,
          message: "You can only view grades for your child's batch",
          data: "",
        });
      }

      if (gradeSheet && !gradeSheet.published) {
        return reply.status(403).send({
          status_code: 403,
          message: "This grade sheet is currently in draft and has not been published.",
          data: "",
        });
      }
    }

    const fieldFilter: any = {
      $or: [
        ...(gradeSheet ? [{ grade_sheet: gradeSheet._id }] : []),
        { batch, subject },
      ],
    };

    const gradeFields = await GradeField.find(fieldFilter)
      .populate("subject", "_id name subject_code total_marks pass_mark")
      .sort({ createdAt: 1 });

    // profile.batch is a Mixed-field path, so it's stored as an ObjectId but
    // isn't auto-cast by Mongoose — match both forms explicitly.
    const students = await User.find({
      role: "student",
      "profile.batch": { $in: [new mongoose.Types.ObjectId(batch), batch] },
    })
      .select("first_name last_name profile.adm_number profile.candidate_code")
      .sort({ "profile.candidate_code": 1 })
      .lean();

    const entryMap: Record<string, Record<string, any>> = {};
    for (const gf of gradeFields) {
      const gfid = String(gf._id);
      for (const entry of ((gf as any).entries || [])) {
        const sid = String(entry.user);
        if (!entryMap[sid]) entryMap[sid] = {};
        entryMap[sid][gfid] = {
          _id: `${gfid}_${sid}`,
          user: sid,
          grade_field: gfid,
          mark: entry.mark,
          is_absent: entry.is_absent,
          remarks: entry.remarks,
          updated_at: entry.updated_at,
        };
      }
    }

    const studentRows = students.map((s: any) => ({
      user: s,
      entries: entryMap[String(s._id)] ?? {},
    }));

    return reply.send({
      status_code: 200,
      message: "Grade matrix fetched successfully",
      data: { gradeFields, students: studentRows },
    });
  } catch (error) {
    return reply.status(500).send({
      status_code: 500,
      message: "Failed to fetch grade matrix",
      error: error instanceof Error ? error.message : "Unknown error",
    });
  }
};

// ─── GET /academics/grade-entry/summary ────────────────────────────────────────
// Per-student, per-subject weighted internal total for a whole batch, capped at
// each subject's total_marks. Powers the Class Performance / Semester Grade Report view.

export const getGradeEntrySummaryHandler = async (
  request: FastifyRequest,
  reply: FastifyReply
) => {
  try {
    const { batch } = request.query as GradeEntrySummaryQuery;

    const requester = await User.findById(request.user.id);
    if (!requester) {
      return reply.status(404).send({ status_code: 404, message: "User not found", data: "" });
    }

    if (!(await isBatchInScope(requester, batch))) {
      return reply.status(403).send({
        status_code: 403,
        message: "This batch is outside your access scope",
        data: "",
      });
    }

    const batchSheets = await GradeSheet.find({ batch }).select("_id").lean();
    const sheetIds = batchSheets.map((s) => s._id);

    const gradeFields = await GradeField.find({
      $or: [
        { batch },
        { grade_sheet: { $in: sheetIds } },
      ],
    })
      .populate("subject", "name subject_code sem total_marks")
      .lean();

    // profile.batch is a Mixed-field path, so it's stored as an ObjectId but
    // isn't auto-cast by Mongoose — match both forms explicitly.
    const students = await User.find({
      role: "student",
      "profile.batch": { $in: [new mongoose.Types.ObjectId(batch), batch] },
    })
      .select("first_name last_name profile.adm_number profile.candidate_code")
      .sort({ "profile.candidate_code": 1 })
      .lean();

    const entryMap: Record<string, Record<string, any>> = {};
    for (const gf of gradeFields as any[]) {
      const gfid = String(gf._id);
      entryMap[gfid] = {};
      for (const entry of (gf.entries || [])) {
        const sid = String(entry.user);
        entryMap[gfid][sid] = entry;
      }
    }

    // Group grade fields by subject
    const subjectMap: Record<string, { subject: any; fields: any[] }> = {};
    for (const gf of gradeFields as any[]) {
      if (!gf.subject) continue;
      const subjectId = String(gf.subject._id);
      if (!subjectMap[subjectId]) subjectMap[subjectId] = { subject: gf.subject, fields: [] };
      subjectMap[subjectId].fields.push(gf);
    }

    const subjects = Object.values(subjectMap).map((s) => s.subject);

    const studentRows = students.map((student: any) => {
      const sid = String(student._id);
      const totals: Record<string, number> = {};

      for (const [subjectId, { subject: subj, fields }] of Object.entries(subjectMap)) {
        let rawTotal = 0;
        for (const field of fields) {
          if (field.type === "moderation") {
            // Applies its raw value to every student directly — no entry, no weightage.
            const moderationValue = Number(field.value);
            if (!Number.isNaN(moderationValue)) rawTotal += moderationValue;
            continue;
          }
          const gfid = String(field._id);
          const entry = entryMap[gfid]?.[sid];
          if (entry) {
            rawTotal += (entry.mark / field.total_mark) * field.weightage;
          }
        }
        const cappedTotal = Math.min(rawTotal, subj.total_marks);
        totals[subjectId] = Math.round(cappedTotal * 100) / 100;
      }

      return { user: student, totals };
    });

    return reply.send({
      status_code: 200,
      message: "Grade summary fetched successfully",
      data: { subjects, students: studentRows },
    });
  } catch (error) {
    return reply.status(500).send({
      status_code: 500,
      message: "Failed to fetch grade summary",
      error: error instanceof Error ? error.message : "Unknown error",
    });
  }
};

// ─── POST /academics/grade-entry/bulk-upsert ───────────────────────────────────
// Create-or-update in a single DB round trip via bulkWrite, so a teacher's grid
// save touches the DB once regardless of how many cells changed.

export const bulkUpsertGradeEntriesHandler = async (
  request: FastifyRequest,
  reply: FastifyReply
) => {
  try {
    const { entries } = request.body as BulkUpsertGradeEntriesBody;

    const requester = await User.findById(request.user.id);
    if (!requester) {
      return reply.status(404).send({ status_code: 404, message: "User not found", data: "" });
    }

    const gradeFieldIds = [...new Set(entries.map((e) => e.grade_field))];
    const gradeFields = await GradeField.find({ _id: { $in: gradeFieldIds } });
    const gradeFieldMap = new Map(gradeFields.map((gf) => [String(gf._id), gf]));

    const now = new Date();
    const ops: any[] = [];
    const rejected: Array<{ data: BulkUpsertGradeEntryItem; reason: string }> = [];

    for (const entryData of entries) {
      const gradeField = gradeFieldMap.get(entryData.grade_field);
      if (!gradeField) {
        rejected.push({ data: entryData, reason: "Grade field not found" });
        continue;
      }

      // Moderation fields apply their raw value to every student directly
      if (gradeField.type === "moderation") {
        rejected.push({ data: entryData, reason: "Grade entries are not needed for moderation fields" });
        continue;
      }

      const mark = entryData.is_absent ? 0 : entryData.mark;
      if (mark > gradeField.total_mark!) {
        rejected.push({
          data: entryData,
          reason: `Mark cannot exceed total mark of ${gradeField.total_mark}`,
        });
        continue;
      }

      const userOid = new mongoose.Types.ObjectId(entryData.user);
      ops.push({
        updateOne: {
          filter: { _id: entryData.grade_field },
          update: { $pull: { entries: { user: userOid } } },
        },
      });
      ops.push({
        updateOne: {
          filter: { _id: entryData.grade_field },
          update: {
            $push: {
              entries: {
                user: userOid,
                mark,
                is_absent: entryData.is_absent,
                remarks: entryData.remarks ?? "",
                updated_at: now,
              },
            },
          },
        },
      });
    }

    if (ops.length === 0) {
      return reply.status(422).send({
        status_code: 422,
        message: "No valid entries to save",
        data: { rejected },
      });
    }

    const result = await GradeField.bulkWrite(ops);

    const savedCount = entries.length - rejected.length;
    const statusCode = rejected.length > 0 ? 207 : 200;
    return reply.status(statusCode).send({
      status_code: statusCode,
      message: `Bulk upsert completed. ${savedCount} saved, ${rejected.length} rejected.`,
      data: {
        matchedCount: result.matchedCount,
        modifiedCount: result.modifiedCount,
        upsertedCount: result.upsertedCount,
        rejected,
      },
    });
  } catch (error) {
    return reply.status(500).send({
      status_code: 500,
      message: "Failed to bulk upsert grade entries",
      error: error instanceof Error ? error.message : "Unknown error",
    });
  }
};
