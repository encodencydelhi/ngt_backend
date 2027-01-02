import { HttpError } from "../../secure/http.ts";

// An expected error with its HTTP status. It is the backend's HttpError, so its status and message reach the
// browser through the app's error handler (src/secure/http.ts reportError).
export class ApiError extends HttpError {
  public statusCode: number;
  public isOperational: boolean;
  public errors: string[];

  constructor(statusCode: number, message: string, errors: string[] = [], stack?: string) {
    super(statusCode, message);
    this.statusCode = statusCode;
    this.isOperational = true;
    this.errors = errors;
    if (stack) this.stack = stack;
  }

  static badRequest(message: string, errors: string[] = []): ApiError {
    return new ApiError(400, message, errors);
  }
  static unauthorized(message = "Unauthorized"): ApiError {
    return new ApiError(401, message);
  }
  static forbidden(message = "Forbidden"): ApiError {
    return new ApiError(403, message);
  }
  static notFound(message = "Not Found"): ApiError {
    return new ApiError(404, message);
  }
  static tooManyRequests(message = "Too many requests"): ApiError {
    return new ApiError(429, message);
  }
  static internal(message = "Internal Server Error"): ApiError {
    return new ApiError(500, message);
  }
}
