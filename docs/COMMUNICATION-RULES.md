# Rules for messages and calls in India

Looked up on 1 January 2027. These rules change often, so look again before adding anything from the second table, and
ask a lawyer before selling Bizora to companies.

## What keeps Bizora simple

| Rule                                          | Applies to                                                                                     | Why not to Bizora                                                             |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| SIM binding, Department of Telecommunications | Chat apps that use an Indian mobile number to identify people or to deliver the service        | People sign in by email. A phone number is only a contact detail.             |
| Commercial communications, TRAI (TCCCPR)      | SMS and phone calls to customers                                                               | Bizora sends email and notifications. Calls and meetings stay inside the app. |
| Permission for chat and internet calls        | None was found in force for apps like this. TRAI's consultation of 2023 was open in April 2026 | Nothing to do. Look again before the mobile app.                              |

Sharing a bill on WhatsApp only opens WhatsApp with the text written. The person sends it from their own account.

No written exemption for office apps was found. That people are not known by a phone number is what counts.

## Before adding one of these

| Idea                                            | What comes with it                                                                                                     |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Sign-in, codes or chat names by phone number    | The SIM rule: new accounts only after checking the SIM in the phone                                                    |
| SMS to customers, also reminders                | Registering the company, the sender name and each text with a telecom company, and keeping the consent of the customer |
| Calls from software to phone numbers            | Telling the telecom company beforehand, with the numbers used. Calls without that count as spam                        |
| Phone numbers in LiveKit (SIP)                  | The same, and the permission for connecting to the telephone network has to be checked                                 |
| Chat or meetings with people of other companies | Bizora would be closer to a public messaging app. Look at all rules again                                              |

## What watches over it

- `tests/unit/communication.test.ts` fails when sign-in learns about phone numbers, when a new input asks for one, or
  when a service for SMS or phone calls is added.
- `tests/server/chat-company.test.ts` lets somebody of another company try every chat, call, file and meeting action with
  the real IDs. It also fails when a new action is missing in it.

## Sources

- SIM binding: https://www.pib.gov.in/PressReleasePage.aspx?PRID=2197146 (1 December 2025) and
  https://www.pib.gov.in/PressReleasePage.aspx?PRID=2348812 (12 December 2026)
- Commercial communications: https://www.trai.gov.in/sites/default/files/2026-09/PR_No119of2026.pdf (18 September 2026)
