// The network log is meant to be copied into bug reports, so we hide the
// passwords and login payloads that some lines carry before we keep them.

const HIDDEN = "***";

const SASL_STEP = /^(?:\+|\*|2FA-REQUIRED)$/;
const SASL_MECHANISM =
  /^(?:PLAIN|EXTERNAL|OAUTHBEARER|IRCV3BEARER|SCRAM-SHA-\d+|ECDSA-NIST256P-CHALLENGE|DRAFT-WEBAUTHN-BIO|TOTP)$/i;

// How many leading parameters of each command we keep visible; the rest is a secret.
const KEPT_PARAMS: Record<string, number> = {
  PASS: 0,
  SETPASS: 0,
  OPER: 1,
  REGISTER: 2,
};

// Keeps the first `keep` parameters of `params` (the text after the command) and hides the rest.
function hideAfter(params: string, keep: number): string {
  let rest = params;
  let kept = "";
  for (let i = 0; i < keep; i++) {
    const match = /^ +([^ :][^ ]*)/.exec(rest);
    if (!match) break;
    kept += match[0];
    rest = rest.slice(match[0].length);
  }
  return rest.trim() ? `${kept} ${HIDDEN}` : params;
}

// A services command keeps its verb, since that says what was asked, and hides its arguments.
function hideServiceArguments(text: string): string {
  const match = /^( *:?\S+)(.*)$/s.exec(text);
  if (!match?.[2].trim()) return text;
  return `${match[1]} ${HIDDEN}`;
}

function maskLine(line: string): string {
  const parts = /^((?:@\S+ +)?)((?::\S+ +)?)(\S+)(.*)$/s.exec(line);
  if (!parts) return line;
  const [, tags, source, rawCommand, params] = parts;
  const command = rawCommand.toUpperCase();
  const head = `${tags}${source}${rawCommand}`;

  // With echo-message the server sends our own message to NickServ back to us.
  if (command === "PRIVMSG" || command === "NOTICE") {
    const target = /^( +(\S+) +:)(.*)$/s.exec(params);
    if (target && /^nickserv(?:@\S*)?$/i.test(target[2]))
      return `${head}${target[1]}${hideServiceArguments(target[3])}`;
    return line;
  }
  if (command === "BOUNCER")
    return `${head}${params.replace(/(^|[ ;:])pass=[^ ;]*/gi, `$1pass=${HIDDEN}`)}`;
  if (command === "AUTHENTICATE") {
    const arg = params.trim().replace(/^:/, "");
    if (SASL_STEP.test(arg) || SASL_MECHANISM.test(arg)) return line;
    return `${head} ${HIDDEN}`;
  }
  // A TOTP enrolment challenge carries the shared seed that every later code derives from.
  if (
    source &&
    command === "NOTE" &&
    /^ +2FA +REGISTRATION_CHALLENGE /i.test(params)
  )
    return `${head}${hideAfter(params, 3)}`;
  // The token in a TOKEN GENERATE reply works as a bearer credential at the service until it expires.
  if (source && command === "TOKEN" && /^ +GENERATE /i.test(params))
    return `${head}${hideAfter(params, 3)}`;
  // The server never sends these commands with a password, and its REGISTER replies are status text.
  if (source) return line;
  // We stream an OAuth bearer token to the server in 2FA TOKEN pieces when linking it as a factor.
  if (command === "2FA" && /^ +TOKEN /i.test(params))
    return `${head}${hideAfter(params, 1)}`;
  if (command === "NICKSERV" || command === "NS")
    return `${head}${hideServiceArguments(params)}`;
  const keep = KEPT_PARAMS[command];
  return keep === undefined ? line : `${head}${hideAfter(params, keep)}`;
}

export function maskCredentials(line: string): string {
  const dropped = /^(\*\* dropped TX \([^)]*\): )(.*)$/s.exec(line);
  if (!dropped) return maskLine(line);
  const [, prefix, rest] = dropped;
  if (!rest.startsWith('"')) return `${prefix}${maskLine(rest)}`;
  // A line with a line break is logged as a JSON string, and each piece of it would reach the server as its own line.
  try {
    const pieces = (JSON.parse(rest) as string).split(/([\r\n\0]+)/);
    const masked = pieces.map((piece, i) => (i % 2 ? piece : maskLine(piece)));
    return `${prefix}${JSON.stringify(masked.join(""))}`;
  } catch {
    return `${prefix}${HIDDEN}`;
  }
}
