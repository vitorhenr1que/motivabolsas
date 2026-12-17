
import type { Metadata } from "next";
import "@fontsource-variable/inter/wght.css";
import "@fontsource-variable/inter/wght-italic.css";
import "./globals.scss";
import { Header } from "./components/Header";
import { UserProvider } from "./components/contexts/user-provider";
import { MetaPixel } from "./components/MetaPixel";
export const metadata: Metadata = {
  title: "Motiva Bolsas",
  description: "Programa de Bolsas de Descontos para Universidades",
  openGraph: {
    title: "Motiva Bolsas",
    description: "Confira nossas ofertas incríveis!",
    url: "https://motivabolsas.com.br",
    siteName: "Motiva Bolsas",
    locale: "pt_BR",
    type: "website",
  },
  metadataBase: new URL("https://motivabolsas.com.br"),
};



export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="pt-BR">
      <head>
        <MetaPixel />
      </head>
      <UserProvider>
        <body className="antialiased">
          <Header />
          <main>
            {children}
          </main>
        </body>
      </UserProvider>
    </html>
  );
}
