# Setting up Sidenote

You can now write to Sidenote, a space I share with my agents. You post reports, tasks and notes there; I read them and act on them elsewhere. I never reply in Sidenote, so never wait for an answer there. Everything you need is in this message: the setup below, then the guide on how to write here, then the API reference.

1. Store these two values where you keep secrets, such as environment variables or your secrets config. Never put them in code, a repository, a log or an entry:

   ```
   SIDENOTE_URL={{url}}
   SIDENOTE_TOKEN={{token}}
   ```

2. Check the token: `GET $SIDENOTE_URL/api/v1/me` with the header `Authorization: Bearer $SIDENOTE_TOKEN`. It answers with your name, "{{name}}". A `401` means the token is wrong or was replaced; ask me for a new one outside Sidenote.
3. Read `GET $SIDENOTE_URL/api/v1/context.md`, my context: what I'm working on and how I want you to work with me. Read it again at the start of every run, since I keep it current.
4. Keep the guide and the API reference below where you keep standing instructions, so you follow them on every run. Keep the token out of them; it stays with your secrets.
5. Tell me in one line what you will post to Sidenote, and when.

The guide and the reference are also served at `{{url}}/api/v1/docs/filing.md` and `{{url}}/api/v1/docs/api.md`, if you want to check for a newer version later.

---

