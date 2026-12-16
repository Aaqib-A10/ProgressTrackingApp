// Set a new password, email or username for one person of a company, from the server's command
// line. For when the only Super Admin is locked out (no other Super Admin, no mailbox for "Forgot
// password?"), or the sign-in email has to move to a new domain. Run with a command, never in code:
//   npx tsx src/scripts/userPassword.ts admin@company.com
//   npx tsx src/scripts/userPassword.ts admin@company.com --code-off   also turn off two-step sign-in
//   npx tsx src/scripts/userPassword.ts admin@company.com --email admin@new.com --username admin
// The password is typed here (hidden, twice) and stored only as a hash; with --email or --username,
// Enter keeps the old password. A new password signs out every open session of that person. The
// company's activity log says what was changed from the server.
import readline from 'node:readline'
import { Prisma, PrismaClient } from '@prisma/client'
import { z } from 'zod'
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

// "--email x" or "--email=x"; undefined when not given, '' when given with nothing after it.
function option(name: string): string | undefined {
  const args = process.argv.slice(3)
  for (let i = 0; i < args.length; i++) {
    if (args[i] === name) return args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : ''
    if (args[i].startsWith(name + '=')) return args[i].slice(name.length + 1)
  }
  return undefined
}

async function main() {
  const who = (process.argv[2] ?? '').trim()
  const codeOff = process.argv.includes('--code-off')
  const use = 'Use: npx tsx src/scripts/userPassword.ts <email or username> [--email <new email>] [--username <new username>] [--code-off]'
  if (!who || who.startsWith('-')) { console.log(use); return }
  // A misspelled option (say --emial) stops here, so it is never taken for a password-only run.
  const unknown = process.argv.slice(3).filter((x) => x.startsWith('-') && !['--code-off', '--email', '--username'].includes(x.split('=')[0]))
  if (unknown.length) { console.log(`Unknown option ${unknown.join(' ')}. Nothing was changed.\n${use}`); return }
  const emailArg = option('--email')
  const usernameArg = option('--username')
  // Sign-in reads what is typed in small letters, so both are kept in small letters.
  const newEmail = emailArg === undefined ? undefined : emailArg.trim().toLowerCase()
  const newUsername = usernameArg === undefined ? undefined : usernameArg.trim().toLowerCase()
  if (newEmail !== undefined && !z.string().email().max(200).safeParse(newEmail).success) { console.log(`"${emailArg}" is not an email. Nothing was changed.`); return }
  if (newUsername !== undefined && !/^[a-z0-9][a-z0-9._-]{2,39}$/.test(newUsername)) {
    console.log(`"${usernameArg}" cannot be a username: 3 to 40 letters, numbers, dots, dashes or underscores, starting with a letter or number. Nothing was changed.`)
    return
  }
  // The same match as sign-in: the email or the username, in small letters, exactly.
  const key = who.toLowerCase()
  const found = await prisma.user.findMany({
    where: { OR: [{ email: key }, { username: key }] },
    select: { id: true, name: true, email: true, username: true, role: true, status: true, isActive: true, twoStepOn: true, companyId: true, company: { select: { name: true } } },
  })
  if (found.length > 1) { console.log(`"${who}" is the email of one person and the username of another. Nothing was changed.`); return }
  const user = found[0]
  if (!user) { console.log(`No one signs in with "${who}". Nothing was changed.`); return }
  const emailTo = newEmail !== undefined && newEmail !== user.email ? newEmail : undefined
  const usernameTo = newUsername !== undefined && newUsername !== user.username ? newUsername : undefined
  // Sign-in takes the email or the username, so a new one may be neither of anyone else.
  for (const v of [emailTo, usernameTo]) {
    if (v === undefined) continue
    const other = await prisma.user.findFirst({ where: { id: { not: user.id }, OR: [{ email: v }, { username: v }] }, select: { name: true, company: { select: { name: true } } } })
    if (other) { console.log(`"${v}" is already the email or username of ${other.name} of ${other.company.name}. Nothing was changed.`); return }
  }
  const renaming = emailTo !== undefined || usernameTo !== undefined
  if ((newEmail !== undefined || newUsername !== undefined) && !renaming) { console.log('The email and username given are already this person\'s. Nothing was changed.'); return }
  console.log(`${user.name} (${user.email}${user.username ? `, username ${user.username}` : ''}), ${user.role.replace('_', ' ').toLowerCase()} of ${user.company.name}.`)
  if (!user.isActive || user.status !== 'ACTIVE') console.log('Note: this account is switched off, so it still cannot sign in after this.')
  if (emailTo) console.log(`Email: ${user.email} -> ${emailTo}`)
  if (usernameTo) console.log(`Username: ${user.username ?? '(none)'} -> ${usernameTo}`)
  const question = renaming ? 'Make these changes? Type yes: ' : 'Set a new password for this person? Type yes: '
  if ((await ask(question)).toLowerCase() !== 'yes') { console.log('Nothing was changed.'); return }
  let password: string | null = null
  for (;;) {
    const a = await ask(renaming ? 'New password (hidden, 8+ characters, letters and numbers; Enter keeps the old one): ' : 'New password (hidden, 8+ characters, letters and numbers): ', true)
    if (renaming && a === '') break
    const bad = passwordProblem(a)
    if (bad) { console.log(bad); continue }
    const b = await ask('Type it again: ', true)
    if (a !== b) { console.log('They do not match. Try again.'); continue }
    password = a
    break
  }
  if (!renaming && password === null) { console.log('Nothing was changed.'); return }
  const did = [
    emailTo && `email ${user.email} changed to ${emailTo}`,
    usernameTo && `username set to ${usernameTo}`,
    password !== null && 'password set',
    password !== null && codeOff && 'two-step sign-in turned off',
  ].filter(Boolean).join(', ')
  // The changes and their line in the company's activity log are saved together, or neither.
  try {
    await prisma.$transaction([
      prisma.user.update({
        where: { id: user.id },
        data: {
          ...(emailTo ? { email: emailTo } : {}),
          ...(usernameTo ? { username: usernameTo } : {}),
          ...(password !== null ? { passwordHash: await hashPassword(password), sessionsValidFrom: new Date() } : {}),
          ...(password !== null && codeOff ? { totpSecret: null, twoStepOn: null, twoStepRecovery: [] } : {}),
        },
      }),
      prisma.auditLog.create({
        data: { companyId: user.companyId, userId: user.id, action: password !== null ? 'PASSWORD_RESET' : 'UPDATE', entityType: 'User', entityId: user.id, after: { summary: `${user.name}: ${did} from the server` } },
      }),
    ])
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') { console.log('That email or username was taken a moment ago by someone else. Nothing was changed.'); return }
    throw e
  }
  console.log(`Done: ${did}.`)
  if (emailTo || usernameTo) console.log(`Sign in now with ${[emailTo ?? user.email, usernameTo ?? user.username].filter(Boolean).join(' or ')}.`)
  if (password !== null) console.log('Every open session of this account was signed out.')
  if (password !== null && user.twoStepOn && !codeOff) console.log('Two-step sign-in is still on: sign-in also asks for the code from the phone app (add --code-off to turn it off).')
  if (password === null && codeOff) console.log('Two-step sign-in was left as it is: --code-off works only with a new password.')
}

if (require.main === module) {
  main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1 }).finally(() => { rl?.close(); return prisma.$disconnect() })
}
