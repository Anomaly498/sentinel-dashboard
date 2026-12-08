import { mkdir, copyFile } from 'node:fs/promises';
await mkdir(new URL('../dist/docs/', import.meta.url), { recursive: true });
await copyFile(new URL('../docs/API_CONTRACT.md', import.meta.url), new URL('../dist/docs/API_CONTRACT.md', import.meta.url));
