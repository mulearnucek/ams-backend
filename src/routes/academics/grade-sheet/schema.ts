import { RouteShorthandOptions } from "fastify";

export const listGradeSheetsSchema: RouteShorthandOptions["schema"] = {
  querystring: {
    type: "object",
    properties: {
      page: { type: "number", minimum: 1, default: 1 },
      limit: { type: "number", minimum: 1, maximum: 500, default: 50 },
      batch: { type: "string" },
      subject: { type: "string" },
      published: { type: "boolean" },
    },
  },
};

export const getGradeSheetByIdSchema: RouteShorthandOptions["schema"] = {
  params: {
    type: "object",
    required: ["id"],
    properties: {
      id: { type: "string" },
    },
  },
};

export const createGradeSheetSchema: RouteShorthandOptions["schema"] = {
  body: {
    type: "object",
    required: ["batch", "subject"],
    properties: {
      batch: { type: "string" },
      subject: { type: "string" },
    },
  },
};

export const updateGradeSheetSchema: RouteShorthandOptions["schema"] = {
  params: {
    type: "object",
    required: ["id"],
    properties: {
      id: { type: "string" },
    },
  },
  body: {
    type: "object",
    properties: {
      published: { type: "boolean" },
    },
  },
};

export const shareGradeSheetSchema: RouteShorthandOptions["schema"] = {
  params: {
    type: "object",
    required: ["id"],
    properties: {
      id: { type: "string" },
    },
  },
  body: {
    type: "object",
    required: ["userId", "access"],
    properties: {
      userId: { type: "string" },
      access: { type: "string", enum: ["view", "edit"] },
      action: { type: "string", enum: ["add", "remove"], default: "add" },
    },
  },
};

export const deleteGradeSheetSchema: RouteShorthandOptions["schema"] = {
  params: {
    type: "object",
    required: ["id"],
    properties: {
      id: { type: "string" },
    },
  },
};
