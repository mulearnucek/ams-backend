import { FastifyRequest, FastifyReply } from "fastify";
import mongoose from "mongoose";
import { GradeSheet, GradeField, GradeEntry } from "@/plugins/db/models/grade.models";
import { Batch, Subject } from "@/plugins/db/models/academics.model";
import { User } from "@/plugins/db/models/auth.model";

interface ListGradeSheetsQuery {
  page?: number;
  limit?: number;
  batch?: string;
  subject?: string;
  published?: boolean;
}

interface GetGradeSheetParams {
  id: string;
}

interface CreateGradeSheetBody {
  batch: string;
  subject: string;
}

interface UpdateGradeSheetBody {
  published?: boolean;
}

interface ShareGradeSheetBody {
  userId: string;
  access: "view" | "edit";
  action?: "add" | "remove";
}

function computeAccess(sheet: any, requester: any): "edit" | "view" {
  if (!requester) return "view";
  if (requester.role === "admin" || requester.role === "principal") return "edit";

  const requesterId = String(requester._id);
  const createdById = String(sheet.created_by?._id || sheet.created_by);
  if (createdById === requesterId) return "edit";

  const staffAdvisorId = String(sheet.batch?.staff_advisor?._id || sheet.batch?.staff_advisor);
  if (staffAdvisorId === requesterId) return "edit";

  if (requester.role === "hod") {
    const dept = requester.profile?.department;
    if (dept && (sheet.batch?.department === dept || sheet.subject?.department === dept)) {
      return "edit";
    }
  }

  const shared = sheet.shared_with?.find(
    (s: any) => String(s.user?._id || s.user) === requesterId
  );
  if (shared && shared.access === "edit") return "edit";

  return "view";
}

export const listGradeSheetsHandler = async (
  request: FastifyRequest,
  reply: FastifyReply
) => {
  try {
    const { page = 1, limit = 50, batch, subject, published } = request.query as ListGradeSheetsQuery;
    const skip = (page - 1) * limit;

    const requester = await User.findById(request.user.id).lean();
    if (!requester) {
      return reply.status(404).send({ status_code: 404, message: "User not found", data: "" });
    }

    const filter: any = {};
    if (batch) filter.batch = batch;
    if (subject) filter.subject = subject;
    if (published !== undefined) filter.published = published;

    const role = (requester as any).role;
    const requesterId = (requester as any)._id;

    if (role === "admin" || role === "principal") {
      // Unrestricted access
    } else if (role === "hod") {
      const dept = (requester as any).profile?.department;
      const deptBatches = await Batch.find({ department: dept }).select("_id").lean();
      const deptSubjects = await Subject.find({ department: dept }).select("_id").lean();
      const batchIds = deptBatches.map((b) => b._id);
      const subjectIds = deptSubjects.map((s) => s._id);

      filter.$or = [
        { batch: { $in: batchIds } },
        { subject: { $in: subjectIds } },
        { created_by: requesterId },
        { "shared_with.user": requesterId },
      ];
    } else if (role === "teacher") {
      const advisedBatches = await Batch.find({ staff_advisor: requesterId }).select("_id").lean();
      const advisedBatchIds = advisedBatches.map((b) => b._id);

      filter.$or = [
        { created_by: requesterId },
        { "shared_with.user": requesterId },
        { batch: { $in: advisedBatchIds } },
      ];
    } else if (role === "student") {
      const studentBatch = (requester as any).profile?.batch;
      if (!studentBatch) {
        return reply.send({
          status_code: 200,
          message: "Grade sheets retrieved successfully",
          data: { gradeSheets: [], pagination: { page, limit, total: 0, totalPages: 0 } },
        });
      }
      filter.batch = studentBatch;
      filter.published = true;
    } else {
      filter._id = null;
    }

    const gradeSheets = await GradeSheet.find(filter)
      .populate("batch", "name adm_year department sem staff_advisor")
      .populate("subject", "_id name subject_code sem type total_marks")
      .populate("created_by", "_id name first_name last_name email")
      .populate("shared_with.user", "_id name first_name last_name email")
      .skip(skip)
      .limit(limit)
      .sort({ updatedAt: -1 })
      .lean();

    const total = await GradeSheet.countDocuments(filter);

    // Compute field counts & access level for each sheet
    const enrichedSheets = await Promise.all(
      gradeSheets.map(async (sheet: any) => {
        const fieldCount = await GradeField.countDocuments({
          $or: [
            { grade_sheet: sheet._id },
            { batch: sheet.batch?._id || sheet.batch, subject: sheet.subject?._id || sheet.subject },
          ],
        });
        const access = computeAccess(sheet, requester);
        return {
          ...sheet,
          field_count: fieldCount,
          access,
        };
      })
    );

    return reply.send({
      status_code: 200,
      message: "Grade sheets retrieved successfully",
      data: {
        gradeSheets: enrichedSheets,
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
      message: "Failed to retrieve grade sheets",
      error: error instanceof Error ? error.message : "Unknown error",
    });
  }
};

export const getGradeSheetByIdHandler = async (
  request: FastifyRequest,
  reply: FastifyReply
) => {
  try {
    const { id } = request.params as GetGradeSheetParams;

    const sheet = await GradeSheet.findById(id)
      .populate("batch", "name adm_year department sem staff_advisor")
      .populate("subject", "_id name subject_code sem type total_marks")
      .populate("created_by", "_id name first_name last_name email")
      .populate("shared_with.user", "_id name first_name last_name email")
      .lean();

    if (!sheet) {
      return reply.status(404).send({
        status_code: 404,
        message: "Grade sheet not found",
        data: "",
      });
    }

    const requester = await User.findById(request.user.id).lean();
    const access = computeAccess(sheet, requester);

    if ((requester as any)?.role === "student" && !sheet.published) {
      return reply.status(403).send({
        status_code: 403,
        message: "This grade sheet is currently in draft and has not been published.",
        data: "",
      });
    }

    const fieldCount = await GradeField.countDocuments({
      $or: [
        { grade_sheet: sheet._id },
        { batch: (sheet.batch as any)?._id || sheet.batch, subject: (sheet.subject as any)?._id || sheet.subject },
      ],
    });

    return reply.send({
      status_code: 200,
      message: "Grade sheet retrieved successfully",
      data: {
        ...sheet,
        field_count: fieldCount,
        access,
      },
    });
  } catch (error) {
    return reply.status(500).send({
      status_code: 500,
      message: "Failed to retrieve grade sheet",
      error: error instanceof Error ? error.message : "Unknown error",
    });
  }
};

export const createGradeSheetHandler = async (
  request: FastifyRequest,
  reply: FastifyReply
) => {
  try {
    const { batch: batchId, subject: subjectId } = request.body as CreateGradeSheetBody;

    const [batch, subject] = await Promise.all([
      Batch.findById(batchId),
      Subject.findById(subjectId),
    ]);

    if (!batch) {
      return reply.status(404).send({ status_code: 404, message: "Batch not found", data: "" });
    }
    if (!subject) {
      return reply.status(404).send({ status_code: 404, message: "Subject not found", data: "" });
    }

    // Check if sheet already exists for this (batch, subject)
    let sheet = await GradeSheet.findOne({ batch: batchId, subject: subjectId })
      .populate("batch", "name adm_year department sem staff_advisor")
      .populate("subject", "_id name subject_code sem type total_marks")
      .populate("created_by", "_id name first_name last_name email")
      .populate("shared_with.user", "_id name first_name last_name email");

    if (sheet) {
      // Associate any orphan grade fields that had batch+subject but no grade_sheet
      await GradeField.updateMany(
        { batch: batchId, subject: subjectId, grade_sheet: { $exists: false } },
        { $set: { grade_sheet: sheet._id } }
      );

      const requester = await User.findById(request.user.id).lean();
      const access = computeAccess(sheet.toObject(), requester);

      return reply.status(200).send({
        status_code: 200,
        message: "Grade sheet already exists",
        data: {
          ...sheet.toObject(),
          access,
        },
      });
    }

    // Create new sheet
    const newSheet = await GradeSheet.create({
      batch: batchId,
      subject: subjectId,
      created_by: request.user.id,
      published: false,
      sem: batch.sem || subject.sem,
      shared_with: [],
    });

    // Associate existing grade fields if any
    await GradeField.updateMany(
      { batch: batchId, subject: subjectId },
      { $set: { grade_sheet: newSheet._id } }
    );

    const populatedSheet = await GradeSheet.findById(newSheet._id)
      .populate("batch", "name adm_year department sem staff_advisor")
      .populate("subject", "_id name subject_code sem type total_marks")
      .populate("created_by", "_id name first_name last_name email")
      .lean();

    return reply.status(201).send({
      status_code: 201,
      message: "Grade sheet created successfully",
      data: {
        ...populatedSheet,
        access: "edit",
        field_count: 0,
      },
    });
  } catch (error) {
    return reply.status(500).send({
      status_code: 500,
      message: "Failed to create grade sheet",
      error: error instanceof Error ? error.message : "Unknown error",
    });
  }
};

export const updateGradeSheetHandler = async (
  request: FastifyRequest,
  reply: FastifyReply
) => {
  try {
    const { id } = request.params as GetGradeSheetParams;
    const { published } = request.body as UpdateGradeSheetBody;

    const sheet = await GradeSheet.findById(id);
    if (!sheet) {
      return reply.status(404).send({ status_code: 404, message: "Grade sheet not found", data: "" });
    }

    const requester = await User.findById(request.user.id).lean();
    const access = computeAccess(sheet.toObject(), requester);
    if (access !== "edit") {
      return reply.status(403).send({ status_code: 403, message: "You do not have permission to update this grade sheet", data: "" });
    }

    if (published !== undefined) {
      sheet.published = published;
      if (published) {
        sheet.published_at = new Date();
      }
      // Also sync published status to grade fields
      await GradeField.updateMany(
        { $or: [{ grade_sheet: sheet._id }, { batch: sheet.batch, subject: sheet.subject }] },
        { $set: { published } }
      );
    }

    await sheet.save();

    const updated = await GradeSheet.findById(id)
      .populate("batch", "name adm_year department sem staff_advisor")
      .populate("subject", "_id name subject_code sem type total_marks")
      .populate("created_by", "_id name first_name last_name email")
      .populate("shared_with.user", "_id name first_name last_name email")
      .lean();

    return reply.send({
      status_code: 200,
      message: "Grade sheet updated successfully",
      data: {
        ...updated,
        access: "edit",
      },
    });
  } catch (error) {
    return reply.status(500).send({
      status_code: 500,
      message: "Failed to update grade sheet",
      error: error instanceof Error ? error.message : "Unknown error",
    });
  }
};

export const shareGradeSheetHandler = async (
  request: FastifyRequest,
  reply: FastifyReply
) => {
  try {
    const { id } = request.params as GetGradeSheetParams;
    const { userId, access, action = "add" } = request.body as ShareGradeSheetBody;

    const sheet = await GradeSheet.findById(id);
    if (!sheet) {
      return reply.status(404).send({ status_code: 404, message: "Grade sheet not found", data: "" });
    }

    const requester = await User.findById(request.user.id).lean();
    const currentAccess = computeAccess(sheet.toObject(), requester);
    if (currentAccess !== "edit") {
      return reply.status(403).send({ status_code: 403, message: "You do not have permission to manage access for this grade sheet", data: "" });
    }

    const targetUser = await User.findById(userId);
    if (!targetUser) {
      return reply.status(404).send({ status_code: 404, message: "Target user not found", data: "" });
    }

    if (action === "remove") {
      sheet.shared_with = (sheet.shared_with as any[]).filter(
        (s) => String(s.user) !== String(userId)
      ) as any;
    } else {
      const existingIdx = (sheet.shared_with as any[]).findIndex(
        (s) => String(s.user) === String(userId)
      );
      if (existingIdx >= 0) {
        sheet.shared_with[existingIdx].access = access;
      } else {
        sheet.shared_with.push({
          user: targetUser._id as any,
          access,
        });
      }
    }

    await sheet.save();

    const updated = await GradeSheet.findById(id)
      .populate("batch", "name adm_year department sem staff_advisor")
      .populate("subject", "_id name subject_code sem type total_marks")
      .populate("created_by", "_id name first_name last_name email")
      .populate("shared_with.user", "_id name first_name last_name email")
      .lean();

    return reply.send({
      status_code: 200,
      message: action === "remove" ? "Access revoked successfully" : "Access granted successfully",
      data: updated,
    });
  } catch (error) {
    return reply.status(500).send({
      status_code: 500,
      message: "Failed to update access",
      error: error instanceof Error ? error.message : "Unknown error",
    });
  }
};

export const deleteGradeSheetHandler = async (
  request: FastifyRequest,
  reply: FastifyReply
) => {
  try {
    const { id } = request.params as GetGradeSheetParams;

    const sheet = await GradeSheet.findById(id);
    if (!sheet) {
      return reply.status(404).send({ status_code: 404, message: "Grade sheet not found", data: "" });
    }

    const requester = await User.findById(request.user.id).lean();
    const isCreator = String(sheet.created_by) === String(requester?._id);
    const isAdmin = (requester as any)?.role === "admin" || (requester as any)?.role === "principal";

    if (!isCreator && !isAdmin) {
      return reply.status(403).send({ status_code: 403, message: "Only the creator or an administrator can delete this grade sheet", data: "" });
    }

    // Delete associated grade fields & entries
    const fields = await GradeField.find({
      $or: [{ grade_sheet: sheet._id }, { batch: sheet.batch, subject: sheet.subject }],
    });
    const fieldIds = fields.map((f) => f._id);
    await GradeEntry.deleteMany({ grade_field: { $in: fieldIds } });
    await GradeField.deleteMany({ _id: { $in: fieldIds } });
    await GradeSheet.findByIdAndDelete(id);

    return reply.send({
      status_code: 200,
      message: "Grade sheet and associated marks deleted successfully",
      data: "",
    });
  } catch (error) {
    return reply.status(500).send({
      status_code: 500,
      message: "Failed to delete grade sheet",
      error: error instanceof Error ? error.message : "Unknown error",
    });
  }
};
