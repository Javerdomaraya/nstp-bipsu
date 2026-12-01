import { Router } from 'express';
import authRouter from '../modules/auth/auth.routes.js';
import addressRouter from '../modules/address/address.routes.js';
import eventsRouter from '../modules/events/events.routes.js';
import followsRouter from '../modules/follows/follows.routes.js';
import nstpRouter from '../modules/nstp/nstp.routes.js';
import paymentsRouter from '../modules/payments/payments.routes.js';
import { softReadLimiter } from '../middleware/rateLimit.js';
import { authenticate, identifyRateLimitUser, requireRole } from '../middleware/authenticate.js';

const apiRouter = Router();

apiRouter.use('/auth', authRouter);
apiRouter.use('/address', addressRouter);
apiRouter.use('/nstp', identifyRateLimitUser, softReadLimiter, nstpRouter);
apiRouter.use('/follows', authenticate, followsRouter);
apiRouter.use('/payments', authenticate, paymentsRouter);
apiRouter.use('/events', authenticate, eventsRouter);

export { requireRole };
export default apiRouter;
