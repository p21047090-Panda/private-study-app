
// Only these 5 Firebase users are authorized.

export const AUTHORIZED_UIDS = [
  "vishwa2102004@gmail.com",
  "p21047090@gmail.com",
  "v87532104@gmail.com",
  "keyurpandya047@gmail.com",
  "vasoyasanjana19@gmail.com"
];

export function isAuthorizedUser(uid) {
  return AUTHORIZED_UIDS.includes(uid);
}
