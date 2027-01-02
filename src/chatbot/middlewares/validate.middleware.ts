import type { Request, Response, NextFunction } from "express";
import { ZodError, type ZodType } from "zod";
import { ApiError } from "../utils/ApiError.ts";

/** Checks the request against a schema of { body, query, params } (the chatbot's schemas, chat.schema.ts) */
export const validateRequest = (schema: ZodType) => (req: Request, _res: Response, next: NextFunction): void => {
  try {
    schema.parse({ body: req.body, query: req.query, params: req.params });
    next();
  } catch (error) {
    if (error instanceof ZodError) {
      const issues = (error.issues || []).map((issue) => `${issue.path.slice(1).join(".")}: ${issue.message}`);
      next(ApiError.badRequest(issues.length ? `Validation failed: ${issues.join("; ")}` : "Validation failed", issues));
    } else next(error);
  }
};
