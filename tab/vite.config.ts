import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import mkcert from "vite-plugin-mkcert";



export default defineConfig({
  plugins: [react(), mkcert()],
server: {
  host: true,
  allowedHosts: ['.devtunnels.ms'],
  proxy: { "/api": "http://localhost:3980" }
}
})