import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PDFDocument } from "pdf-lib";
import { hasEncryptDictionary } from "./convert";
import {
  DOCUMENT_ICC_CANDIDATES,
  DOCUMENT_PASSWORD_MAX,
  DOCUMENT_PASSWORD_MIN,
  DOCUMENT_TOOL_TIMEOUT_MS,
} from "@/config/documents";

/**
 * Outils PDF installés sur le serveur : qpdf (mot de passe AES-256, retrait
 * d'un mot de passe) et Ghostscript (PDF/A pour l'archivage). Chaque appel
 * travaille dans un dossier temporaire supprimé ensuite ; les mots de passe
 * passent par des fichiers de ce dossier, jamais par la ligne de commande.
 */

export class PdfToolError extends Error {
  constructor(
    public code: "unavailable" | "password" | "protected" | "damaged" | "invalid_password",
    /** Message de l'outil (journaux du serveur seulement ; jamais de mot de passe). */
    public detail = "",
  ) {
    super(`pdf_tool_${code}`);
  }
}

type ToolResult = { code: number; stderr: string };

function run(command: string, args: string[], cwd: string): Promise<ToolResult> {
  return new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      {
        cwd,
        timeout: DOCUMENT_TOOL_TIMEOUT_MS,
        maxBuffer: 1024 * 1024,
        env: { PATH: process.env.PATH, NODE_ENV: process.env.NODE_ENV } as NodeJS.ProcessEnv,
      },
      (error, _stdout, stderr) => {
        if (!error) return resolve({ code: 0, stderr: String(stderr) });
        const failure = error as NodeJS.ErrnoException & { code?: number | string; killed?: boolean };
        // Outil absent du serveur.
        if (failure.code === "ENOENT") return reject(new PdfToolError("unavailable"));
        if (failure.killed) return reject(new PdfToolError("damaged"));
        resolve({ code: typeof failure.code === "number" ? failure.code : 1, stderr: String(stderr) });
      },
    );
  });
}

async function inTempDir<T>(work: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(path.join(tmpdir(), "doc-"));
  try {
    return await work(dir);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** Mot de passe accepté : longueur raisonnable, sur une seule ligne. */
export function validPdfPassword(password: string): boolean {
  return (
    password.length >= DOCUMENT_PASSWORD_MIN &&
    password.length <= DOCUMENT_PASSWORD_MAX &&
    !/[\r\n\u0000]/.test(password)
  );
}

/** Le PDF est protégé (mot de passe à l'ouverture ou restrictions). */
export async function isPdfEncrypted(bytes: Uint8Array): Promise<boolean> {
  try {
    const pdf = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
    return pdf.isEncrypted;
  } catch {
    // Illisible par la bibliothèque : chiffré s'il le déclare.
    return hasEncryptDictionary(bytes);
  }
}

/**
 * Copie protégée par un mot de passe (AES-256) : il faut le mot de passe pour
 * l'ouvrir. Avec « restrict », l'impression, la copie et la modification sont
 * aussi interdites.
 */
export async function protectPdf(
  bytes: Uint8Array,
  options: { password: string; restrict: boolean },
): Promise<Uint8Array> {
  if (!validPdfPassword(options.password)) throw new PdfToolError("invalid_password");
  return inTempDir(async (dir) => {
    await writeFile(path.join(dir, "in.pdf"), bytes);
    // Instructions au format JSON de qpdf (versions 11 et 12) : les mots de passe restent hors de
    // la ligne de commande et sont lus tels quels, même s'ils commencent par « - ».
    const job = {
      inputFile: "in.pdf",
      outputFile: "out.pdf",
      encrypt: {
        userPassword: options.password,
        // Mot de passe « propriétaire » aléatoire, jamais gardé : les restrictions ne se lèvent pas.
        ownerPassword: randomBytes(24).toString("base64url"),
        "256bit": options.restrict ? { print: "none", modify: "none", extract: "n", annotate: "n" } : {},
      },
    };
    await writeFile(path.join(dir, "job.json"), JSON.stringify(job), { mode: 0o600 });
    const result = await run("qpdf", ["--job-json-file=job.json"], dir);
    // 3 : avertissements, le fichier est produit quand même.
    if (result.code === 2 && /password/i.test(result.stderr)) throw new PdfToolError("protected");
    if (result.code !== 0 && result.code !== 3) throw new PdfToolError("damaged", result.stderr);
    return new Uint8Array(await readFile(path.join(dir, "out.pdf")));
  });
}

/**
 * PDF protégé rendu libre : avec son mot de passe (vide pour un PDF qui
 * s'ouvre sans mot de passe mais interdit l'impression ou la modification).
 */
export async function unlockPdf(bytes: Uint8Array, password: string): Promise<Uint8Array> {
  if (password.length > DOCUMENT_PASSWORD_MAX || /[\r\n\u0000]/.test(password))
    throw new PdfToolError("password");
  return inTempDir(async (dir) => {
    await writeFile(path.join(dir, "in.pdf"), bytes);
    const job = {
      inputFile: "in.pdf",
      outputFile: "out.pdf",
      decrypt: "",
      ...(password ? { password } : {}),
    };
    await writeFile(path.join(dir, "job.json"), JSON.stringify(job), { mode: 0o600 });
    const result = await run("qpdf", ["--job-json-file=job.json"], dir);
    if (result.code === 2 && /password/i.test(result.stderr)) throw new PdfToolError("password");
    if (result.code !== 0 && result.code !== 3) throw new PdfToolError("damaged", result.stderr);
    return new Uint8Array(await readFile(path.join(dir, "out.pdf")));
  });
}

/** Profil de couleurs sRGB installé avec Ghostscript (exigé par le PDF/A). */
function iccProfile(): string | null {
  const configured = process.env.DOCUMENTS_ICC_PROFILE;
  const candidates = configured ? [configured, ...DOCUMENT_ICC_CANDIDATES] : DOCUMENT_ICC_CANDIDATES;
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

/** Copie au format PDF/A-2b (archivage à long terme : polices et couleurs incluses). */
export async function convertToPdfA(bytes: Uint8Array): Promise<Uint8Array> {
  if (await isPdfEncrypted(bytes)) throw new PdfToolError("protected");
  const icc = iccProfile();
  if (!icc) throw new PdfToolError("unavailable");
  return inTempDir(async (dir) => {
    await writeFile(path.join(dir, "in.pdf"), bytes);
    await writeFile(
      path.join(dir, "pdfa.ps"),
      [
        `/ICCProfile (${icc.replace(/[()\\]/g, "\\$&")}) def`,
        "[/_objdef {icc_PDFA} /type /stream /OBJ pdfmark",
        "[{icc_PDFA} << /N 3 >> /PUT pdfmark",
        "[{icc_PDFA} ICCProfile (r) file /PUT pdfmark",
        "[/_objdef {OutputIntent_PDFA} /type /dict /OBJ pdfmark",
        "[{OutputIntent_PDFA} << /Type /OutputIntent /S /GTS_PDFA1 /DestOutputProfile {icc_PDFA} /OutputConditionIdentifier (sRGB) >> /PUT pdfmark",
        "[{Catalog} << /OutputIntents [ {OutputIntent_PDFA} ] >> /PUT pdfmark",
        "",
      ].join("\n"),
    );
    const result = await run(
      "gs",
      [
        "-q",
        "-dPDFA=2",
        "-dBATCH",
        "-dNOPAUSE",
        "-dPDFACompatibilityPolicy=1",
        "-sColorConversionStrategy=RGB",
        "-sDEVICE=pdfwrite",
        `--permit-file-read=${icc}`,
        "-sOutputFile=out.pdf",
        "pdfa.ps",
        "in.pdf",
      ],
      dir,
    );
    if (result.code !== 0) throw new PdfToolError("damaged", result.stderr);
    const out = new Uint8Array(await readFile(path.join(dir, "out.pdf")));
    if (out.length === 0) throw new PdfToolError("damaged");
    return out;
  });
}
