import { Response } from 'express';

/**
 * Sends a response in the standard success shape:
 * { success: true, data: {}, message: "" }
 */
export function sendSuccess<T>(
  res: Response,
  data: T,
  message = 'OK',
  statusCode = 200
): Response {
  return res.status(statusCode).json({
    success: true,
    data,
    message,
  });
}

export interface PaginatedResult<T> {
  items: T[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export function sendPaginated<T>(
  res: Response,
  result: PaginatedResult<T>,
  message = 'OK'
): Response {
  return res.status(200).json({
    success: true,
    data: result.items,
    message,
    pagination: {
      page: result.page,
      limit: result.limit,
      total: result.total,
      totalPages: result.totalPages,
    },
  });
}
