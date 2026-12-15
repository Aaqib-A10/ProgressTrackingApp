#!/usr/bin/env python3
"""The nginx site file of Metriq, for a move to another domain. Called by nginx-domain.sh (which backs the file up,
tests the result with "nginx -t" and puts the backup back when nginx says no). It only ever touches the server
blocks of Metriq: the ones that serve /var/www/pulsetrack, and the ones that carry the same names.

  nginx-domain.py report <site-file> [new-name]     what is there now (changes nothing)
  nginx-domain.py add    <site-file> <new-name>     nginx also answers on the new name
  nginx-domain.py move   <site-file> <new-name>     a page opened on an old name goes to the new one
  nginx-domain.py off    <site-file> <new-name>     the old names are switched off: nothing is answered on them
  nginx-domain.py back   <site-file>                take the "move" or the "off" out again
  nginx-domain.py old-names <site-file> <new-name>  the names Metriq answers on, without the new one
"""
import re
import sys

ROOT = re.compile(r'(?m)^[ \t]*root\s+/var/www/pulsetrack(/[^\s;]*)?\s*;')
START = '# pt-move:'
END = '# pt-move end'
OFF_START = '# pt-off:'
OFF_END = '# pt-off end'


def blocks(s):
    """(start, end) of every top-level "server { ... }", end just after its closing brace."""
    out = []
    for m in re.finditer(r'(?m)^[ \t]*server\s*\{', s):
        i, depth, quote, n = m.end(), 1, '', len(s)
        while i < n and depth:
            c = s[i]
            if quote:
                if c == '\\':
                    i += 1
                elif c == quote:
                    quote = ''
            elif c in '"\'':
                quote = c
            elif c == '#':
                j = s.find('\n', i)
                i = n if j < 0 else j
                continue
            elif c == '{':
                depth += 1
            elif c == '}':
                depth -= 1
            i += 1
        if not depth:
            out.append((m.start(), i))
    return out


def names_of(block):
    out = []
    for m in re.finditer(r'(?m)^[ \t]*server_name\s+([^;]+);', block):
        out += m.group(1).split()
    return out


def ours(s):
    """The server blocks that are Metriq's: they serve its files, or carry one of the names of a block that does."""
    all_blocks = blocks(s)
    mine = set()
    for a, b in all_blocks:
        if ROOT.search(s[a:b]):
            mine.update(names_of(s[a:b]))
    return [(a, b) for a, b in all_blocks if ROOT.search(s[a:b]) or mine.intersection(names_of(s[a:b]))]


def plain(name):
    return re.fullmatch(r'[a-z0-9]([a-z0-9.-]*[a-z0-9])?', name) is not None


def edit(s, change):
    """Run change(block) on each of Metriq's server blocks, last one first so the places stay right."""
    for a, b in reversed(ours(s)):
        s = s[:a] + change(s[a:b]) + s[b:]
    return s


def add(block, new):
    def line(m):
        have = m.group(2).split()
        want = [new] + (['www.' + new] if any(h.startswith('www.') for h in have) else [])
        extra = [w for w in want if w not in have]
        return m.group(0) if not extra else '%s%s %s;' % (m.group(1), m.group(2).rstrip(), ' '.join(extra))
    block = re.sub(r'(?m)^([ \t]*server_name\s+)([^;]+);', line, block)
    # Certbot's "send http to https" rules name the host (over several lines): one more for each new name.
    have = names_of(block)
    def host_if(m):
        old = m.group(1)
        twin = ('www.' + new) if old.startswith('www.') else new
        if old in (new, 'www.' + new) or twin not in have or ('$host = %s)' % twin) in block:
            return m.group(0)
        return m.group(0) + '\n' + m.group(0).replace('$host = %s)' % old, '$host = %s)' % twin)
    return re.sub(r'(?m)^[ \t]*if \(\$host = ([^)\s]+)\) \{[^}]*\}[^\n]*', host_if, block)


def take_out(block):
    for a, b in ((START, END), (OFF_START, OFF_END)):
        block = re.sub(r'\n[ \t]*' + re.escape(a) + r'.*?' + re.escape(b) + r'[^\n]*', '', block, flags=re.S)
    return block


def off(block, new):
    block = take_out(block)
    old = [h for h in names_of(block) if plain(h) and h not in (new, 'www.' + new)]
    m = re.search(r'\n([ \t]*)location\s', block)
    if not old or not m or not ROOT.search(block):
        return block
    pad = m.group(1)
    hosts = '|'.join(re.escape(h).replace('\\-', '-') for h in old)
    lines = [
        OFF_START + ' the old address is switched off. Nothing of Metriq is answered on it any more: not a page, not the',
        '# API, not a file. nginx closes the connection without an answer. Metriq lives on ' + new + '.',
        'if ($host ~* "^(' + hosts + ')$") { return 444; }',
        OFF_END,
    ]
    text = '\n' + '\n'.join(pad + l for l in lines)
    return block[:m.start()] + text + block[m.start():]


def move(block, new):
    block = take_out(block)
    old = [h for h in names_of(block) if plain(h) and h not in (new, 'www.' + new)]
    m = re.search(r'\n([ \t]*)location\s', block)
    if not old or not m or not ROOT.search(block):
        return block
    pad = m.group(1)
    hosts = '|'.join(re.escape(h).replace('\\-', '-') for h in old)
    lines = [
        START + ' a page opened on the old address goes to the same page on ' + new + '. The API, the files, the',
        '# connector of apps and the phone app stay where they are, so everything set up with the old address keeps working.',
        'set $pt_move "";',
        'if ($host ~* "^(' + hosts + ')$") { set $pt_move "1"; }',
        'if ($request_method != GET) { set $pt_move ""; }',
        'if ($http_accept !~* "text/html") { set $pt_move ""; }',
        'if ($http_user_agent ~ "MetriqApp") { set $pt_move ""; }',
        'if ($uri ~ "^/(api|uploads|assets|\\.well-known)/") { set $pt_move ""; }',
        'if ($pt_move) { return 302 https://' + new + '$request_uri; }',
        END,
    ]
    text = '\n' + '\n'.join(pad + l for l in lines)
    return block[:m.start()] + text + block[m.start():]


def report(s, new):
    mine = ours(s)
    if not mine:
        print('   No server block of Metriq found (none serves /var/www/pulsetrack).')
        return
    for a, b in mine:
        block = s[a:b]
        listens = sorted(set(re.findall(r'(?m)^[ \t]*listen\s+([^;]+);', block)))
        serves = 'the app' if ROOT.search(block) else 'a helper block (no files)'
        print('   server: ' + ' '.join(names_of(block)) + '  [' + serves + '; listen ' + ', '.join(listens or ['80']) + ']')
        for c in sorted(set(re.findall(r'(?m)^[ \t]*ssl_certificate\s+([^;]+);', block))):
            print('CERT ' + c.strip())
        if ROOT.search(block):
            api = re.search(r'location\s+/api/\s*\{([^}]*)\}', block)
            print('   /api/ passes the name it was asked for (Host): ' + ('yes' if api and re.search(r'proxy_set_header\s+Host\s+\$(host|http_host)', api.group(1)) else 'NO'))
            print('   old pages are sent on to the new address: ' + ('yes' if START in block else 'no'))
            print('   the old address is switched off: ' + ('yes' if OFF_START in block else 'no'))
    if new:
        print('   nginx knows ' + new + ': ' + ('yes' if any(new in names_of(s[a:b]) for a, b in mine) else 'no'))


def main():
    mode, path = sys.argv[1], sys.argv[2]
    new = (sys.argv[3] if len(sys.argv) > 3 else '').strip().lower()
    s = open(path).read()
    if mode == 'report':
        report(s, new)
        return
    if mode == 'old-names':
        seen = []
        for x, y in ours(s):
            seen += [h for h in names_of(s[x:y]) if plain(h) and h not in (new, 'www.' + new) and h not in seen]
        print(' '.join(seen))
        return
    if mode in ('add', 'move', 'off') and not plain(new):
        sys.exit('Give the new name, like metriqofficial.com')
    if not [1 for a, b in ours(s) if ROOT.search(s[a:b])]:
        sys.exit('No server block of Metriq found in ' + path)
    if mode == 'add':
        out = edit(s, lambda b: add(b, new))
    elif mode == 'move':
        out = edit(s, lambda b: move(b, new))
        if START not in out:
            sys.exit('Could not find where to put the rule (no old name, or no "location" in the block).')
    elif mode == 'off':
        out = edit(s, lambda b: off(b, new))
        if OFF_START not in out:
            sys.exit('Could not find where to put the rule (no old name, or no "location" in the block).')
    elif mode == 'back':
        out = edit(s, take_out)
    else:
        sys.exit('Unknown mode ' + mode)
    if out == s:
        print('SAME')
        return
    open(path, 'w').write(out)
    print('CHANGED')


if __name__ == '__main__':
    main()
