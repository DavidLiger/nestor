/**
 * Clés d'API : Gestionnaire d'identification de Windows, identifiants génériques (créés par David :
 * « cmdkey /generic:<nom> /user:nestor /pass »). La clé reste en mémoire ; elle est déclarée aux masques dès sa lecture.
 */
import { execFile } from 'node:child_process';
import path from 'node:path';
import { declarerSecret } from '../projets/secrets.js';
import { ErreurIA } from './types.js';

export type LireCle = (nom: string) => Promise<string>;

/** Une clé plus courte masquerait des morceaux de texte ordinaire. */
export const LONGUEUR_MIN_CLE = 12;

// CredRead par PowerShell : aucune dépendance npm. Nom reçu par l'environnement, clé rendue en base64 sur la sortie.
const SCRIPT = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class CoffreNestor {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct CREDENTIAL {
    public uint Flags; public uint Type; public string TargetName; public string Comment;
    public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
    public uint BlobSize; public IntPtr Blob; public uint Persist; public uint AttributeCount;
    public IntPtr Attributes; public string TargetAlias; public string UserName;
  }
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true, EntryPoint = "CredReadW")]
  static extern bool CredRead(string target, uint type, uint flags, out IntPtr cred);
  [DllImport("advapi32.dll")] static extern void CredFree(IntPtr cred);
  public static byte[] Lire(string nom) {
    IntPtr p;
    if (!CredRead(nom, 1, 0, out p)) return null;
    try {
      CREDENTIAL c = (CREDENTIAL)Marshal.PtrToStructure(p, typeof(CREDENTIAL));
      byte[] b = new byte[c.BlobSize];
      if (c.BlobSize > 0) Marshal.Copy(c.Blob, b, 0, (int)c.BlobSize);
      return b;
    } finally { CredFree(p); }
  }
}
'@
$b = [CoffreNestor]::Lire($env:NESTOR_NOM_CLE)
if ($null -eq $b) { exit 3 }
[Console]::Out.Write([Convert]::ToBase64String($b))
`;

function lireDansWindows(nom: string): Promise<string> {
  const powershell = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const args = ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(SCRIPT, 'utf16le').toString('base64')];
  return new Promise((resoudre, rejeter) => {
    execFile(powershell, args, { env: { ...process.env, NESTOR_NOM_CLE: nom }, windowsHide: true, timeout: 30_000 }, (err, sortie) => {
      // Jamais err.message ni la sortie dans l'erreur : rien de ce qui a été lu ne doit en sortir.
      if (err) {
        const absente = (err as { code?: unknown }).code === 3;
        return rejeter(new ErreurIA('cle', absente ? `Clé « ${nom} » absente du coffre de Windows` : `Lecture du coffre de Windows impossible (clé « ${nom} »)`));
      }
      resoudre(Buffer.from(sortie.trim(), 'base64').toString('utf16le')); // cmdkey et le panneau de configuration écrivent en UTF-16
    });
  });
}

const lues = new Map<string, Promise<string>>();

/** Lit une clé (une seule fois par processus) et la déclare aux masques. */
export function lireCle(nom: string): Promise<string> {
  let p = lues.get(nom);
  if (!p) {
    p = (async () => {
      if (process.platform !== 'win32') throw new ErreurIA('cle', `Clé « ${nom} » : coffre de Windows indisponible sur ce système`);
      const cle = (await lireDansWindows(nom)).trim();
      if (cle.length < LONGUEUR_MIN_CLE || !/^[\x21-\x7e]+$/.test(cle)) {
        throw new ErreurIA('cle', `Clé « ${nom} » refusée : ${LONGUEUR_MIN_CLE} caractères au moins, sans espace ni accent`);
      }
      declarerSecret(cle);
      return cle;
    })();
    lues.set(nom, p);
    p.catch(() => lues.delete(nom)); // clé ajoutée au coffre après coup : relue au prochain appel
  }
  return p;
}
