import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { VaultNotice } from "@/components/vault/vault-notice";

// A vault page that is switched off here, such as Reviews without a sign-off contract.
export default function VaultNotFound() {
  return (
    <VaultNotice title="Page not found" description="This page isn't available in your vault.">
      <Link href="/vault" className={buttonVariants()}>
        Back to vault
      </Link>
    </VaultNotice>
  );
}
