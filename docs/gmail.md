# Connect Gmail

You do this once. Saathi is not reviewed by Google yet, so each person who tries it needs to be a test user of a Google project.

## In Google

1. Open https://console.cloud.google.com, sign in and create a project named `Saathi`. Select it at the top.
2. Search for **Gmail API**, open it and click **Enable**.
3. Search for **Google Auth Platform** and click **Get started**. App name `Saathi`, your own email for support and contact, audience **External**.
4. Open **Audience**. Under **Test users**, add the Gmail address Saathi will send from.
5. Open **Clients**, then **Create client**. Type **Desktop app**, name `Saathi laptop`. Click **Create**, then **Download JSON** at once: Google shows the secret only one time.

Keep the JSON file outside this folder. It must never be committed or shared.

## In Saathi

1. Open **Connections**, find **Gmail** and click **I have the file, connect**.
2. Choose the JSON file.
3. Sign in on Google's page. Google says the app is not verified. This is normal for your own test app: click **Continue**.
4. Tick both permissions and click **Continue**.
5. Under **Files for your emails**, click **Add a folder** and choose where your documents are. Click **Choose my resume** if you want to send it by name.

Google ends the login of test apps after 7 days. If that happens, click **Connect again**.

## What Saathi may do

| Permission | Why |
|---|---|
| Manage drafts and send emails | To save your email as a draft and send it after your click |
| View your email messages | To read back the email it just sent, and check the address and the file |

**Save draft** keeps an email in Gmail to send later. If you change that draft in Gmail, finish it there: Saathi will not overwrite your changes.

Saathi never opens your other emails. If the connection breaks while sending, it searches your Sent folder for that one email, so it is never sent twice.
