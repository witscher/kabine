/** SQL-Dateien als Text (Vite ?raw), z. B. scripts/staging-sanitize.sql */
declare module "*.sql?raw" {
  const content: string;
  export default content;
}

declare module "*.md?raw" {
  const content: string;
  export default content;
}

declare module "*.ts?raw" {
  const content: string;
  export default content;
}

declare module "*.tsx?raw" {
  const content: string;
  export default content;
}
