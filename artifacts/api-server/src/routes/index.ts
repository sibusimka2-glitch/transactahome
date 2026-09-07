import { Router, type IRouter } from "express";
import healthRouter from "./health";
import authRouter from "./auth";
import listingsRouter from "./listings";
import complianceRouter from "./compliance";
import verificationRouter from "./verification";
import savedSearchesRouter from "./saved-searches";
import offersRouter from "./offers";
import casesRouter from "./cases";
import notificationsRouter from "./notifications";
import marketRouter from "./market";
import dashboardRouter from "./dashboard";
import uploadRouter from "./upload";
import bondRouter from "./bond";
import capabilitiesRouter from "./capabilities";
import adminRouter from "./admin";
import toursRouter from "./tours";

const router: IRouter = Router();

router.use(healthRouter);
router.use(authRouter);
router.use(capabilitiesRouter);
router.use(listingsRouter);
router.use(toursRouter);
router.use(complianceRouter);
router.use(verificationRouter);
router.use(savedSearchesRouter);
router.use(offersRouter);
router.use(casesRouter);
router.use(notificationsRouter);
router.use(marketRouter);
router.use(dashboardRouter);
router.use(uploadRouter);
router.use(bondRouter);
router.use(adminRouter);

export default router;
