import { handleDevSigner } from "@/lib/wallet/dev-signer-server";

export const dynamic = "force-dynamic";

async function handle(req: Request) {
  // Folded at build time: a production server never reaches the handler.
  if (process.env.NODE_ENV !== "development") return new Response("Not found", { status: 404 });
  return handleDevSigner(req, {
    NODE_ENV: process.env.NODE_ENV,
    NEXT_PUBLIC_DEV_SIGNER: process.env.NEXT_PUBLIC_DEV_SIGNER,
    DEV_SIGNER_ACCOUNT_ID: process.env.DEV_SIGNER_ACCOUNT_ID,
    DEV_SIGNER_KEY: process.env.DEV_SIGNER_KEY,
  });
}

export { handle as GET, handle as POST };
