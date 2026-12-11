import { handleDevSigner } from "@/lib/wallet/dev-signer-server";

export const dynamic = "force-dynamic";

async function handle(req: Request) {
  // Folded at build time: a production server never reaches the handler.
  if (process.env.NODE_ENV !== "development") return new Response("Not found", { status: 404 });
  return handleDevSigner(req, {
    NODE_ENV: process.env.NODE_ENV,
    NEXT_PUBLIC_DEV_SIGNER: process.env.NEXT_PUBLIC_DEV_SIGNER,
    // OWNER_KEY is the same key the api and scripts use for the owner.
    DEV_SIGNER_KEY: process.env.DEV_SIGNER_KEY ?? process.env.OWNER_KEY,
    DEV_SIGNER_ADDRESS: process.env.DEV_SIGNER_ADDRESS,
  });
}

export { handle as GET, handle as POST };
