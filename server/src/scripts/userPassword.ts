// Set a new password for one person of a company, from the server's command line. For when the
// only Super Admin is locked out (no other Super Admin, no mailbox for "Forgot password?").
// Run with a command, never in code:
//   npx tsx src/scripts/userPassword.ts admin@company.com
//   npx tsx src/scripts/userPassword.ts admin@company.com --code-off   also turn off two-step sign-in
// The password is typed here (hidden, twice) and stored only as a hash. Every open session of that
// person is signed out, and the company's activity log says the password was set from the server.
import readline from 'node:readline'
import { PrismaClient } from '@prisma/client'
import { hashPassword } from '../lib/auth'
import { passwordProblem } from './owner'

const prisma = new PrismaClient()

// One reader for the whole run whose lines queue up, so typed or pasted lines are never lost
// between questions; while a password is asked every key shows as *, until the next question.
let rl: readline.Interface | null = null
let lines: AsyncIterator<string> | null = null
let hiddenQ: string | null = null
async function ask(q: string, hidden = false): Promise<string> {
  if (!rl) {
    // No history, so the arrow keys cannot bring back a password typed before.
    const r = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: !!process.stdin.isTTY, historySize: 0 })
    rl = r
    const out = r as unknown as { _writeToOutput: (s: string) => void; output: NodeJS.WriteStream; line: string }
    // While a password is asked nothing typed is ever written: a redraw of the line (Backspace,
    // arrows, Ctrl U) shows the question and one * per character.
    out._writeToOutput = (s: string) => {
      if (!hiddenQ) out.output.write(s)
      else if (s.includes(hiddenQ)) out.output.write(s.slice(0, s.indexOf(hiddenQ) + hiddenQ.length) + '*'.repeat(out.line.length))
      else out.output.write(s.length === 1 ? '*' : '')
    }
    lines = rl[Symbol.asyncIterator]()
  }
  hiddenQ = hidden ? q : null
  rl.setPrompt(q)
  rl.prompt()
  const next = await lines!.next()
  if (!process.stdin.isTTY || hidden) process.stdout.write('\n')
  if (next.done) throw new Error('Stopped before an answer was typed. Nothing was changed.')
  const answer = String(next.value).replace(/\r$/, '')
  return hidden ? answer : answer.trim() // a password is kept exactly as typed, as sign-in reads it
}

async function main() {
  const who = (process.argv[2] ?? '').trim()
  const codeOff = process.argv.includes('--code-off')
  if (!who || who.startsWith('-')) { console.log('Use: npx tsx src/scripts/userPassword.ts <email or username> [--code-off]'); return }
  // The same match as sign-in: the email or the username, in small letters, exactly.
  const key = who.toLowerCase()
  const found = await prisma.user.findMany({
    where: { OR: [{ email: key }, { username: key }] },
    select: { id: true, name: true, email: true, role: true, status: true, isActive: true, twoStepOn: true, companyId: true, company: { select: { name: true } } },
  })
  if (found.length > 1) { console.log(`"${who}" is the email of one person and the username of another. Nothing was changed.`); return }
  const user = found[0]
  if (!user) { console.log(`No one signs in with "${who}". Nothing was changed.`); return }
  console.log(`${user.name} (${user.email}), ${user.role.replace('_', ' ').toLowerCase()} of ${user.company.name}.`)
  if (!user.isActive || user.status !== 'ACTIVE') console.log('Note: this account is switched off, so it still cannot sign in after this.')
  if ((await ask('Set a new password for this person? Type yes: ')).toLowerCase() !== 'yes') { console.log('Nothing was changed.'); return }
  for (;;) {
    const a = await ask('New password (hidden, 8+ characters, letters and numbers): ', true)
    const bad = passwordProblem(a)
    if (bad) { console.log(bad); continue }
    const b = await ask('Type it again: ', true)
    if (a !== b) { console.log('They do not match. Try again.'); continue }
    // The password and its line in the company's activity log are saved together, or neither.
    await prisma.$transaction([
      prisma.user.update({
        where: { id: user.id },
        data: { passwordHash: await hashPassword(a), sessionsValidFrom: new Date(), ...(codeOff ? { totpSecret: null, twoStepOn: null, twoStepRecovery: [] } : {}) },
      }),
      prisma.auditLog.create({
        data: { companyId: user.companyId, userId: user.id, action: 'PASSWORD_RESET', entityType: 'User', entityId: user.id, after: { summary: `Password of ${user.name} set from the server${codeOff ? ', two-step sign-in turned off' : ''}` } },
      }),
    ])
    break
  }
  console.log('Done. The new password works now; every open session of this account was signed out.')
  if (user.twoStepOn && !codeOff) console.log('Two-step sign-in is still on: sign-in also asks for the code from the phone app (add --code-off to turn it off).')
}

if (require.main === module) {
  main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1 }).finally(() => { rl?.close(); return prisma.$disconnect() })
}
