import type { CapacitorConfig } from "@capacitor/cli";
import app from "./student-app/app.config.json";

const config: CapacitorConfig = {
  appId: app.appId,
  appName: app.appName,
  webDir: "android-web",
  plugins: {
    SplashScreen: { launchAutoHide: true, launchShowDuration: 3000 },
  },
};
export default config;
