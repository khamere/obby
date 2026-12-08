# Uploading images to your own file host

Pasting or dropping an image into the message box uploads it and sends the
link. Normally the file goes to the host the IRC network advertises. If the
network has none, or you would rather keep your screenshots on your own
server, point Obby at your own [Zipline](https://zipline.diced.sh) under
**Settings → Preferences → File uploads**.

## Setup

1. In Zipline, open your user menu → **Settings** and copy your **token**.
2. In Obby, enter the address of your Zipline (for example
   `https://img.example.com`) and paste the token, then **Save**.

Both are stored in this browser only, so each browser or device is set up
once. When a host is configured, it is used for every network, even ones that
offer their own file host. **Remove** switches back to the network's host.

Zipline v3 and v4 both work. Other uploaders that take a multipart `file`
field on `POST <address>/api/upload` and answer with the file URL (in the
`Location` header, a `url` field or the body) work too.

## Deleting uploads after a while

Under **Settings → Preferences → File uploads → Your own file host**, pick a
time in **Delete uploads after** and **Save**. Obby then sends `Expires-At`
(Zipline v3) and `x-zipline-deletes-at` (Zipline v4) with `1h`, `1d` or `7d`
on each upload, and each version reads its own header. With **Never**, Obby
sends neither, so a default expiration set in Zipline still applies.

- The choice covers every upload to your host: pasted, dropped and picked
  files, voice messages, recordings and encrypted attachments. A network's
  own file host never gets these headers.
- On Zipline v3, a default expiration set on the server replaces the time
  Obby sends.
- On Zipline v4, a maximum expiration set on the server refuses a longer
  time and the upload fails. Pick a shorter one.
- Other uploaders ignore the headers and keep the file.
- Zipline removes expired files on a schedule, so a link can work a little
  longer than the time you picked.

Afterwards the link is dead. The message stays in the chat history, the
preview is gone, the link opens the host's not-found page, and an encrypted
attachment shows as no longer available on the server. Expiry only stops new
downloads from the host: a preview someone already has open stays until they
reload, and a copy anyone saved stays with them.

## Choosing the domain of upload links

A Zipline that is reachable on several domains answers with a link on its
default domain. To get links on another one, enter it under **Settings →
Preferences → File uploads → Your own file host → Link domain** (the name
only, like `img.example.com`) and **Save**. Obby then sends it as
`x-zipline-domain` on each upload, and Zipline v4 builds the link with it.
With the field empty, Obby sends no such header.

- The domain has to be one your Zipline is reachable on, or the links lead
  nowhere.
- Zipline v3 and other uploaders ignore the header.
- Links on this domain preview the same way as links on the Zipline address.

## Metadata is removed first

Screenshots and photos carry more than pixels. Photos hold EXIF data such as
the camera, the time and often the GPS position; desktop screenshots hold the
monitor name and window position; many files hold XMP, IPTC or comment
blocks. By default Obby strips all of this from PNG, JPEG and WebP images
before uploading, whichever host the file goes to. The picture itself is not
re-encoded, so it looks the same and colour profiles stay. A JPEG's rotation
tag is kept, since without it phone photos would show sideways.

Other file types are sent unchanged. If an image is too damaged to parse, it
is not uploaded rather than sent with its metadata. Turn the behaviour off
under **Settings → Preferences → File uploads → Remove metadata from images**.

## The host must allow uploads from Obby

The upload is a cross-origin request from the Obby site to your Zipline, so
Zipline has to answer the browser's CORS preflight. If it does not, the
upload fails with "Could not reach the file host" and nothing is sent. Add
these headers on the reverse proxy in front of Zipline for `/api/upload`:

```text
Access-Control-Allow-Origin: https://your-obby.example
Access-Control-Allow-Headers: authorization, content-type, expires-at, x-zipline-deletes-at, x-zipline-domain
Access-Control-Allow-Methods: POST, OPTIONS
```

and answer `OPTIONS` requests with `204`. Replace the origin with the address
you open Obby from. `*` works as the origin too, because the upload sends no
cookies.

Obby sends the two expiry headers only once you pick a time under **Delete
uploads after**. A host that does not allow them fails every upload from then
on with "Could not reach the file host. Check your connection, or allow the
expires-at and x-zipline-deletes-at headers on the host (CORS).", and the file
goes back to the message box. Choosing **Never** brings back the old request.

Obby sends `x-zipline-domain` only once a **Link domain** is saved. A host
that does not allow it fails every upload from then on, and the message names
the headers to allow. Emptying the field brings back the old request.

## Keep the token private

Anyone with the token can upload as you. Only enter it on devices you
control, and regenerate it in Zipline if a device is lost.

Links to files on your host preview at Safe and Trusted Sources, the same as
a site under Allowed Sites: a link on it that redirects to another site shows
as a plain link.
