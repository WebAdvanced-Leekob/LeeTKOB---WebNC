import type { NextFunction, Request, Response } from 'express';

/**
 * Express 4 does not catch a rejected promise from an async handler: on
 * Node 20 an unhandled rejection stops the whole API process. Passing it to
 * next() lets the final error handler in app.ts answer 500 problem+json.
 */
export function asyncHandler<P>(
  handler: (req: Request<P>, res: Response, next: NextFunction) => Promise<void>
): (req: Request<P>, res: Response, next: NextFunction) => void {
  return (req, res, next) => {
    handler(req, res, next).catch(next);
  };
}
