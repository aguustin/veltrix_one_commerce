-- AlterTable
ALTER TABLE "user_preference" ADD COLUMN     "dashboard_widgets" TEXT[] DEFAULT ARRAY[]::TEXT[];

