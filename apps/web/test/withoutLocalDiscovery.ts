import { afterAll, vi } from "vite-plus/test";

// 连接服务在导入应用模块时就会启动。把当前测试页设为无本地后端的托管入口，
// 仅使用各用例提供的连接状态，不让发现请求落到 Vitest 或开发服务器。
vi.stubEnv("VITE_HTTP_URL", "");
vi.stubEnv("VITE_WS_URL", "");
vi.stubEnv("VITE_HOSTED_APP_URL", window.location.origin);
afterAll(() => vi.unstubAllEnvs());
