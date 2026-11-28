import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getMessages } from "next-intl/server";

/** Page de signature : jamais référencée ; textes de la visionneuse envoyés au navigateur. */
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function SignerLayout({ children }: LayoutProps<"/[locale]/signer">) {
  const messages = await getMessages();
  return (
    <NextIntlClientProvider
      messages={{
        signer: messages.signer,
        errors: messages.errors,
        manager: {
          documents: { viewer: messages.manager.documents.viewer, editor: messages.manager.documents.editor },
        },
      }}
    >
      {children}
    </NextIntlClientProvider>
  );
}
