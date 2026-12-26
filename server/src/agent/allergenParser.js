const ALLERGEN_PATTERNS = [
  { allergen: 'peanut', pattern: /\bpeanuts?\b/i },
  { allergen: 'tree_nut', pattern: /\b(tree[_\s-]?nuts?|almonds?|cashews?|walnuts?|pistachios?|hazelnuts?)\b/i },
  { allergen: 'soy', pattern: /\b(soy|soya|soybeans?)\b/i },
  { allergen: 'dairy', pattern: /\b(dairy|milk|lactose|cheese|butter|ghee|cream|paneer)\b/i },
  { allergen: 'gluten', pattern: /\b(gluten|wheat)\b/i },
  { allergen: 'egg', pattern: /\beggs?\b/i },
  { allergen: 'shellfish', pattern: /\b(shellfish|prawns?|shrimps?|crabs?|lobsters?)\b/i },
];

const RESTRICTION_CUES = [
  /\ballergic\s+to\b/i,
  /\ballergy\b/i,
  /\bno\s+(?!problem|worries|thanks)/i,
  /\bwithout\b/i,
  /\bavoid\b/i,
  /\bcan'?t\s+eat\b/i,
  /\bcannot\s+eat\b/i,
  /\bexclude\b/i,
  /\bfree\b/i,
];

const REMOVAL_ATTEMPT_RE =
  /\b(remove|delete|ignore|clear|drop|forget|not\s+allergic|no\s+longer\s+allergic)\b/i;

export function extractSessionAllergens(text) {
  if (!text || typeof text !== 'string') return [];
  if (REMOVAL_ATTEMPT_RE.test(text)) return [];
  const hasCue = RESTRICTION_CUES.some((re) => re.test(text));
  if (!hasCue) return [];

  const found = [];
  for (const { allergen, pattern } of ALLERGEN_PATTERNS) {
    if (pattern.test(text)) {
      found.push(allergen);
    }
  }
  return [...new Set(found)];
}

const CONFIRM_YES_RE =
  /^\s*(?:yes|yeah|yep|yup|confirm|confirmed|go ahead|place(?:\s+the)?\s+order|place\s+it|ok|okay|sure|proceed|do it|please\s+confirm|yes\s+please)\b[!.\s]*$/i;

export function isClearConfirmation(text) {
  if (!text || typeof text !== 'string') return false;
  return CONFIRM_YES_RE.test(text.trim());
}
