
// Connect Firebase email addresses with custom names.

export const USER_PROFILES = {
  "vishwa2102004@gmail.com": "Vishwa",
  "p21047090@gmail.com": "Panda",
  "v87532104@gmail.com": "Vishu",
  "keyurpandya047@gmail.com": "Keyur",
  "vasoyasanjana19@gmail.com": "Sanjana"
};

// Get the custom name of a user.
export function getUserName(email) {
  if (!email) return "Unknown User";

  return USER_PROFILES[email.toLowerCase()] || "Unknown User";
}
