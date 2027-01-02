/** @type {import('next').NextConfig} */
const nextConfig = {
  experimental: {
    // Chart screenshots are sent to the Rex server action as base64.
    serverActions: {
      bodySizeLimit: "12mb",
    },
    // Sprint 1.3: lucide-react/date-fns/etc. are already in Next's default
    // optimizePackageImports list, but framer-motion is not. It's imported
    // across many top-level client components (dashboard shell, auth forms,
    // password strength meter) and isn't barrel/tree-shake-friendly by
    // default, so every route that touches it pulls in its full module
    // graph. Adding it here lets Next.js's compiler apply the same
    // per-module import optimization it gives the default list, reducing
    // the module count (and therefore compile/bundle weight) each of those
    // routes pays — with zero change to behavior or animation output.
    optimizePackageImports: ["framer-motion"],
  },
  // sharp is a native dependency used server-side by the Rex Vision Engine.
  serverExternalPackages: ["sharp"],
};
export default nextConfig;
