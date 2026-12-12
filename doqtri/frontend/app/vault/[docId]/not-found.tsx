import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { VaultNotice } from "@/components/vault/vault-notice";

export default function NoteNotFound() {
  return (
    <VaultNotice title="Note not found" description="This note was deleted or you don't have access.">
      <Link href="/vault" className={buttonVariants()}>
        Back to vault
      </Link>
    </VaultNotice>
  );
}
