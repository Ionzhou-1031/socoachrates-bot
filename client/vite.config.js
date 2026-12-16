import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// 纯前端：浏览器直连用户的 API，无后端代理。
// base: './' 让构建产物可部署到任意静态目录/子路径。
export default defineConfig({
  plugins: [react()],
  base: './',
  server: {
    port: 5173,
  },
});
