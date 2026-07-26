export function analyzeContextGaps(businessContext) {
  const gaps = [];
  
  if (!businessContext.businessDescription || businessContext.confidenceScore === "LOW") {
    gaps.push({
      id: "businessDescription",
      question: "What does your business do?",
      placeholder: "e.g., We're a roofing company in Denver specializing in residential jobs",
      priority: "critical",
      autoFilled: false
    });
  }
  
  const rawSignOff = (businessContext.signOff || '').trim();
  const isPlaceholderSignOff = !rawSignOff || ['unknown', 'n/a', 'none', 'null', 'undefined'].includes(rawSignOff.toLowerCase());
  if (isPlaceholderSignOff) {
    gaps.push({
      id: "signOff",
      question: "How do you usually sign off your emails?",
      placeholder: "e.g., Cheers, Mo",
      priority: "critical",
      autoFilled: false
    });
  }
  
  if (!businessContext.keyInstructions || businessContext.keyInstructions.length === 0) {
    gaps.push({
      id: "keyInstructions",
      question: "Any rules your worker should always follow?",
      placeholder: "e.g., Always mention we offer free estimates",
      priority: "medium",
      autoFilled: false
    });
  }
  
  // If the scan DID infer answers, present them for confirmation instead
  if (businessContext.businessDescription && (businessContext.confidenceScore === "MEDIUM" || businessContext.confidenceScore === "HIGH")) {
    // This is already filled but the user might want to review it.
    // In V1, we'll treat "auto-inferred" with HIGH confidence as "no gap".
    // If it's MEDIUM, we'll ask for confirmation.
    if (businessContext.confidenceScore === "MEDIUM") {
      gaps.push({
        id: "businessDescription",
        question: "We think your business does this — is this right?",
        prefilled: businessContext.businessDescription,
        priority: "confirmation",
        autoFilled: true
      });
    }
  }
  
  return gaps;
}
