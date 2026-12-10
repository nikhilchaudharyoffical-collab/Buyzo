import { Router, type IRouter } from "express";
import healthRouter from "./health";
import storeRouter from "./store";
import adminRouter from "./admin";
import paymentsRouter from "./payments";
import myOrdersRouter from "./myorders";
import reviewsRouter from "./reviews";
import resetRouter from "./reset";
import instagramRouter, { botRegisterRouter } from "./instagram";

const router: IRouter = Router();

router.use(healthRouter);
router.use(storeRouter);
router.use(paymentsRouter);
router.use(myOrdersRouter);
router.use(reviewsRouter);
router.use("/admin/reset", resetRouter);
router.use("/admin/instagram", instagramRouter);
router.use("/instagram-bot/register", botRegisterRouter);
router.use("/admin", adminRouter);

export default router;
