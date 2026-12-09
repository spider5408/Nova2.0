import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { ArrowLeft, ArrowRight, CheckCircle2, FolderOpen, KeyRound, ShieldCheck, Sparkles, Cpu } from 'lucide-react'
import { call } from '../lib/api'
import { useApp } from '../lib/app-state'
import { Button, Input, Select, Field, cx } from '../components/ui'
import { DEFAULT_MODEL, FALLBACK_MODELS, PERMISSION_LABELS } from '@shared/models'
import type { ModelInfo, PermissionCategory, PermissionPolicy } from '@shared/types'

const STEPS = ['Welcome', 'API key', 'Validate', 'Model', 'Workspace', 'Permissions', 'Ready']

export function Onboarding(): React.JSX.Element {
  const { settings, apiKey, updateSettings, refreshApiKey, toast } = useApp()
  const [step, setStep] = useState(0)
  const [key, setKey] = useState('')
  const [testing, setTesting] = useState(false)
  const [keyError, setKeyError] = useState<string | null>(null)
  const [models, setModels] = useState<ModelInfo[]>(FALLBACK_MODELS)
  const [model, setModel] = useState(DEFAULT_MODEL)
  const [workspace, setWorkspace] = useState(settings?.workspaceRoot ?? '')
  const [perms, setPerms] = useState(settings?.permissions)

  useEffect(() => {
    if (settings) {
      setWorkspace(settings.workspaceRoot)
      setPerms(settings.permissions)
    }
  }, [settings])

  const validate = async (): Promise<void> => {
    setTesting(true)
    setKeyError(null)
    try {
      const res = await call('apiKey.save', key)
      if (!res.ok) {
        setKeyError(('error' in res && res.error) || 'Validation failed')
        setStep(1)
      } else {
        if (res.models?.length) setModels(res.models)
        await refreshApiKey()
        setStep(3)
      }
    } catch (e) {
      setKeyError((e as Error).message)
    } finally {
      setTesting(false)
    }
  }

  const finish = async (): Promise<void> => {
    await updateSettings({ defaultModel: model, utilityModel: model, workspaceRoot: workspace, permissions: perms, onboarded: true })
    toast('success', 'Welcome to Nova 2.0')
  }

  const canNext = step !== 1 || key.trim().length > 10 || apiKey?.configured
  const next = (): void => {
    if (step === 1) {
      if (key.trim()) {
        setStep(2)
        void validate()
      } else if (apiKey?.configured) setStep(3)
      return
    }
    if (step === 6) {
      void finish()
      return
    }
    setStep((s) => s + 1)
  }

  return (
    <div className="h-full w-full flex items-center justify-center bg-[radial-gradient(ellipse_at_top,color-mix(in_oklab,var(--accent)_25%,transparent),transparent_60%)]">
      <div className="drag fixed top-0 inset-x-0 h-9" />
      <div className="w-[620px] rounded-3xl border border-line bg-panel/90 backdrop-blur shadow-2xl overflow-hidden">
        <div className="flex gap-1.5 px-8 pt-6">
          {STEPS.map((s, i) => (
            <div key={s} className={cx('h-1 flex-1 rounded-full transition-colors', i <= step ? 'bg-accent' : 'bg-line')} />
          ))}
        </div>
        <div className="px-8 py-7 min-h-[360px]">
          <AnimatePresence mode="wait">
            <motion.div key={step} initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -20 }} transition={{ duration: 0.18 }}>
              {step === 0 && (
                <div className="text-center pt-6">
                  <div className="mx-auto size-16 rounded-2xl bg-gradient-to-br from-accent to-fuchsia-500 flex items-center justify-center text-white text-3xl font-bold shadow-xl shadow-accent/30">N</div>
                  <h1 className="mt-6 text-3xl font-semibold tracking-tight">Welcome to Nova 2.0</h1>
                  <p className="mt-3 text-muted max-w-md mx-auto">
                    An autonomous desktop agent for coding, research, productivity and your PC — powered exclusively by Anthropic's Claude models. You stay in control: Nova asks before anything sensitive.
                  </p>
                </div>
              )}
              {step === 1 && (
                <div className="space-y-5">
                  <Header icon={<KeyRound />} title="Connect your Anthropic API key" />
                  <p className="text-sm text-muted">
                    Create a key in the Claude Console (console.anthropic.com → API Keys). Nova stores it encrypted with Windows credential protection (DPAPI) in the main process — it is never exposed to the UI, logs or conversations.
                  </p>
                  <Field label="API key">
                    <Input type="password" autoFocus value={key} onChange={(e) => setKey(e.target.value)} placeholder="sk-ant-…" onKeyDown={(e) => e.key === 'Enter' && canNext && next()} />
                  </Field>
                  {apiKey?.configured && !key && <div className="text-xs text-emerald-400">A key is already configured ({apiKey.source === 'environment' ? 'ANTHROPIC_API_KEY environment variable' : 'secure store'}). You can continue.</div>}
                  {keyError && <div className="text-sm text-red-400">{keyError}</div>}
                </div>
              )}
              {step === 2 && (
                <div className="text-center pt-12 space-y-4">
                  <Sparkles className="size-10 mx-auto text-accent animate-pulse" />
                  <div className="text-lg font-medium">{testing ? 'Validating your key with the Anthropic API…' : 'Validated'}</div>
                </div>
              )}
              {step === 3 && (
                <div className="space-y-5">
                  <Header icon={<Cpu />} title="Choose your default Claude model" />
                  <div className="flex items-center gap-2 text-sm text-emerald-400">
                    <CheckCircle2 className="size-4" /> API key validated
                  </div>
                  <Field label="Default model" hint="You can pick a different model for each thread. Claude Opus 5.5 is recommended.">
                    <Select value={model} onChange={(e) => setModel(e.target.value)} className="w-full">
                      {models.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.displayName} ({m.id})
                        </option>
                      ))}
                    </Select>
                  </Field>
                </div>
              )}
              {step === 4 && (
                <div className="space-y-5">
                  <Header icon={<FolderOpen />} title="Default workspace folder" />
                  <p className="text-sm text-muted">Agents work here by default. They can only modify files inside this folder, your project folders and folders you add later.</p>
                  <div className="flex gap-2">
                    <Input value={workspace} onChange={(e) => setWorkspace(e.target.value)} />
                    <Button
                      onClick={async () => {
                        const f = await call('dialog.openFolder', 'Choose workspace folder')
                        if (f) setWorkspace(f)
                      }}
                    >
                      Browse
                    </Button>
                  </div>
                </div>
              )}
              {step === 5 && perms && (
                <div className="space-y-4">
                  <Header icon={<ShieldCheck />} title="Computer permissions" />
                  <div className="space-y-1.5 max-h-[280px] overflow-y-auto pr-1">
                    {(Object.keys(PERMISSION_LABELS) as PermissionCategory[]).map((c) => (
                      <div key={c} className="flex items-center gap-3 rounded-lg border border-line px-3 py-2">
                        <div className="flex-1 min-w-0">
                          <div className="text-sm">{PERMISSION_LABELS[c].label}</div>
                          <div className="text-xs text-muted truncate">{PERMISSION_LABELS[c].description}</div>
                        </div>
                        <Select value={perms[c]} onChange={(e) => setPerms({ ...perms, [c]: e.target.value as PermissionPolicy })} className="h-8 text-xs w-24">
                          <option value="allow">Allow</option>
                          <option value="ask">Ask</option>
                          <option value="deny">Deny</option>
                        </Select>
                      </div>
                    ))}
                  </div>
                  <p className="text-xs text-muted">Deletions and destructive commands always ask, whatever you choose here.</p>
                </div>
              )}
              {step === 6 && (
                <div className="text-center pt-10">
                  <CheckCircle2 className="size-14 mx-auto text-emerald-400" />
                  <h2 className="mt-5 text-2xl font-semibold">You're all set</h2>
                  <p className="mt-2 text-muted">Press <b>Ctrl+Shift+Space</b> anywhere to summon Nova, or <b>Ctrl+K</b> inside the app.</p>
                </div>
              )}
            </motion.div>
          </AnimatePresence>
        </div>
        <div className="flex justify-between px-8 pb-6">
          <Button variant="ghost" icon={<ArrowLeft className="size-4" />} onClick={() => setStep((s) => (s === 3 ? 1 : Math.max(0, s - 1)))} disabled={step === 0 || testing}>
            Back
          </Button>
          <Button variant="primary" onClick={next} disabled={!canNext || testing} loading={testing}>
            {step === 6 ? 'Open Nova' : 'Continue'} <ArrowRight className="size-4" />
          </Button>
        </div>
      </div>
    </div>
  )
}

function Header({ icon, title }: { icon: React.ReactNode; title: string }): React.JSX.Element {
  return (
    <div className="flex items-center gap-3">
      <div className="size-10 rounded-xl bg-accent-soft text-accent flex items-center justify-center [&>svg]:size-5">{icon}</div>
      <h2 className="text-xl font-semibold">{title}</h2>
    </div>
  )
}
