import { FastifyInstance } from "fastify";
import authMiddleware from "@/middleware/auth";
import { isAnyStaff } from "@/middleware/roles";
import {
  listGradeSheetsHandler,
  getGradeSheetByIdHandler,
  createGradeSheetHandler,
  updateGradeSheetHandler,
  shareGradeSheetHandler,
  deleteGradeSheetHandler,
} from "./service";
import {
  listGradeSheetsSchema,
  getGradeSheetByIdSchema,
  createGradeSheetSchema,
  updateGradeSheetSchema,
  shareGradeSheetSchema,
  deleteGradeSheetSchema,
} from "./schema";

export default async function (fastify: FastifyInstance) {
  // Authentication required for all routes
  fastify.addHook("preHandler", authMiddleware);

  // List grade sheets - accessible by staff and students
  fastify.get("/", { schema: listGradeSheetsSchema }, listGradeSheetsHandler);

  // Get single grade sheet by ID - accessible by staff and students (if published)
  fastify.get("/:id", { schema: getGradeSheetByIdSchema }, getGradeSheetByIdHandler);

  // Create grade sheet - any staff member
  fastify.post("/", { schema: createGradeSheetSchema, preHandler: [isAnyStaff] }, createGradeSheetHandler);

  // Update grade sheet (e.g. publish/unpublish) - staff only
  fastify.put("/:id", { schema: updateGradeSheetSchema, preHandler: [isAnyStaff] }, updateGradeSheetHandler);

  // Share grade sheet with other teachers - staff only
  fastify.post("/:id/share", { schema: shareGradeSheetSchema, preHandler: [isAnyStaff] }, shareGradeSheetHandler);

  // Delete grade sheet - creator or admin
  fastify.delete("/:id", { schema: deleteGradeSheetSchema, preHandler: [isAnyStaff] }, deleteGradeSheetHandler);
}
