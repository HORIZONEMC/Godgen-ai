# GODGEN AI — Stage 02

This commit prepares the mobile workspace UI and a Supabase database schema.

## Selected settings
- Admin access: owner + selected staff.
- Attachments planned: images, PDF, DOC, DOCX and TXT.
- Chat: no app-level daily message cap; provider limits still apply.
- Images: 10 per user per India calendar day.

## Current status
The GitHub Pages frontend is a UI preview. Authentication, uploads, AI chat, voice and image generation are **not live yet**. Do not enter real passwords or upload private files into this preview.

## Backend setup
1. Create a Supabase project. If a provider account or its terms require an adult, ask a parent/guardian to handle that step.
2. Run `supabase/schema.sql` in the Supabase SQL Editor.
3. Register the owner account and set its verified UUID to role `owner` in SQL.
4. Promote only selected trusted accounts to `staff`.
5. Create a private Storage bucket named `user-attachments` and add per-user Storage policies plus file-size/type limits.
6. Add the Supabase project URL and public anon key to frontend configuration only after RLS is enabled.
7. Build authenticated Edge Functions for image, chat and voice providers. Keep provider secrets and service-role keys in server-side secrets only.
8. The image function must reserve quota via `reserve_generation()` before calling the image provider.

## Security
- Never put service-role keys or AI provider secrets in `index.html`, GitHub Pages or any public repository.
- Admin requests must verify the profile role on the server.
- Users must never be able to change their own role or blocked status.
- The SQL schema is a starting point; staff-invite acceptance and Storage policies still need implementation and testing before production.
