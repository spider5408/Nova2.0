import fs from 'fs'
import path from 'path'
import { desc, eq } from 'drizzle-orm'
import { getDb, schema } from '../db'
import { bus } from '../events'
import type { Project } from '@shared/types'
import { now, uid } from '../util'
import * as gitSvc from './git'

const changed = (): void => bus.ui({ type: 'data.changed', entity: 'projects' })

export type ProjectTemplate = 'empty' | 'node-ts' | 'python' | 'react-vite' | 'html'

const TEMPLATES: Record<ProjectTemplate, Record<string, string>> = {
  empty: { 'README.md': '# {{name}}\n' },
  'node-ts': {
    'README.md': '# {{name}}\n\nNode.js + TypeScript project.\n\n```\nnpm install\nnpm run dev\n```\n',
    'package.json': '{\n  "name": "{{slug}}",\n  "version": "0.1.0",\n  "type": "module",\n  "scripts": {\n    "dev": "tsx src/index.ts",\n    "build": "tsc",\n    "test": "node --test"\n  },\n  "devDependencies": {\n    "tsx": "^4.0.0",\n    "typescript": "^5.6.0"\n  }\n}\n',
    'tsconfig.json': '{\n  "compilerOptions": { "target": "ES2022", "module": "NodeNext", "moduleResolution": "NodeNext", "strict": true, "outDir": "dist" },\n  "include": ["src"]\n}\n',
    'src/index.ts': 'console.log("Hello from {{name}}")\n',
    '.gitignore': 'node_modules\ndist\n'
  },
  python: {
    'README.md': '# {{name}}\n\n```\npython -m venv .venv\n.venv\\Scripts\\activate\npip install -r requirements.txt\npython main.py\n```\n',
    'main.py': 'def main() -> None:\n    print("Hello from {{name}}")\n\n\nif __name__ == "__main__":\n    main()\n',
    'requirements.txt': '',
    'tests/test_main.py': 'from main import main\n\n\ndef test_main(capsys):\n    main()\n    assert "Hello" in capsys.readouterr().out\n',
    '.gitignore': '.venv\n__pycache__\n'
  },
  'react-vite': {
    'README.md': '# {{name}}\n\nReact + Vite app.\n\n```\nnpm install\nnpm run dev\n```\n',
    'package.json': '{\n  "name": "{{slug}}",\n  "private": true,\n  "version": "0.1.0",\n  "type": "module",\n  "scripts": { "dev": "vite", "build": "vite build", "preview": "vite preview" },\n  "dependencies": { "react": "^19.0.0", "react-dom": "^19.0.0" },\n  "devDependencies": { "@vitejs/plugin-react": "^5.0.0", "vite": "^7.0.0" }\n}\n',
    'vite.config.js': "import { defineConfig } from 'vite'\nimport react from '@vitejs/plugin-react'\nexport default defineConfig({ plugins: [react()] })\n",
    'index.html': '<!doctype html>\n<html><head><meta charset="UTF-8" /><title>{{name}}</title></head>\n<body><div id="root"></div><script type="module" src="/src/main.jsx"></script></body></html>\n',
    'src/main.jsx': "import { createRoot } from 'react-dom/client'\nfunction App() { return <h1>{{name}}</h1> }\ncreateRoot(document.getElementById('root')).render(<App />)\n",
    '.gitignore': 'node_modules\ndist\n'
  },
  html: {
    'index.html': '<!doctype html>\n<html><head><meta charset="UTF-8" /><title>{{name}}</title><link rel="stylesheet" href="style.css" /></head>\n<body><h1>{{name}}</h1><script src="script.js"></script></body></html>\n',
    'style.css': 'body { font-family: system-ui, sans-serif; margin: 2rem; }\n',
    'script.js': 'console.log("{{name}}")\n'
  }
}

export const projects = {
  list(): Project[] {
    return getDb().select().from(schema.projects).orderBy(desc(schema.projects.lastOpenedAt)).all()
  },
  get(id: string | null | undefined): Project | null {
    if (!id) return null
    return getDb().select().from(schema.projects).where(eq(schema.projects.id, id)).get() ?? null
  },
  /** Register an existing folder as a project. */
  open(folder: string, name?: string, description = ''): Project {
    const abs = path.resolve(folder)
    if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) throw new Error(`Folder not found: ${abs}`)
    const existing = projects.list().find((p) => path.resolve(p.path).toLowerCase() === abs.toLowerCase())
    if (existing) {
      projects.touch(existing.id)
      return existing
    }
    const p: Project = { id: uid(), name: name || path.basename(abs), path: abs, description, createdAt: now(), lastOpenedAt: now() }
    getDb().insert(schema.projects).values(p).run()
    changed()
    return p
  },
  async create(parentDir: string, name: string, template: ProjectTemplate = 'empty', initGit = true, description = ''): Promise<Project> {
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'project'
    const dir = path.join(parentDir, slug)
    if (fs.existsSync(dir) && fs.readdirSync(dir).length) throw new Error(`${dir} already exists and is not empty`)
    fs.mkdirSync(dir, { recursive: true })
    for (const [rel, content] of Object.entries(TEMPLATES[template])) {
      const f = path.join(dir, rel)
      fs.mkdirSync(path.dirname(f), { recursive: true })
      fs.writeFileSync(f, content.replaceAll('{{name}}', name).replaceAll('{{slug}}', slug))
    }
    if (initGit) await gitSvc.init(dir).catch(() => '')
    return projects.open(dir, name, description)
  },
  update(id: string, patch: Partial<Pick<Project, 'name' | 'description'>>): Project | null {
    getDb().update(schema.projects).set(patch).where(eq(schema.projects.id, id)).run()
    changed()
    return projects.get(id)
  },
  touch(id: string): void {
    getDb().update(schema.projects).set({ lastOpenedAt: now() }).where(eq(schema.projects.id, id)).run()
    changed()
  },
  remove(id: string): void {
    getDb().delete(schema.projects).where(eq(schema.projects.id, id)).run()
    changed()
  }
}
