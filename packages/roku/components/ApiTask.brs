sub init()
    m.top.functionName = "handleRequest"
end sub

sub handleRequest()
    req = m.top.request
    if req = invalid then return
    kind = req.kind
    result = { kind: kind, ok: false, id: req.id }

    if kind = "home"
        result.content = buildHome()
        result.ok = result.content <> invalid
    else if kind = "search"
        result.content = buildSearch(req.query)
        result.ok = result.content <> invalid
    else if kind = "video"
        result.content = buildVideo(req.id)
        result.ok = result.content <> invalid
    else if kind = "channel"
        result.content = buildChannel(req.id)
        result.ok = result.content <> invalid
    end if

    m.top.response = result
end sub

' ---------- HTTP ----------

function getJson(path as String) as Dynamic
    http = CreateObject("roUrlTransfer")
    http.SetCertificatesFile("common:/certs/ca-bundle.crt")
    http.InitClientCertificates()
    http.RetainBodyOnError(true)
    http.AddHeader("Accept", "application/json")
    http.AddHeader("X-Client", "roku")
    http.SetUrl(ApiBase() + path)
    port = CreateObject("roMessagePort")
    http.SetMessagePort(port)
    if not http.AsyncGetToString() then return invalid
    msg = Wait(15000, port)
    if Type(msg) <> "roUrlEvent"
        http.AsyncCancel()
        return invalid
    end if
    if msg.GetResponseCode() < 200 or msg.GetResponseCode() > 299
        print "[itv] HTTP "; msg.GetResponseCode(); " "; path; " "; msg.GetFailureReason()
        return invalid
    end if
    body = ParseJson(msg.GetString())
    if body = invalid then return invalid
    if body.data = invalid then return invalid
    return body.data
end function

' ---------- builders ----------

' A live channel tile.
function channelNode(ch as Object) as Object
    n = CreateObject("roSGNode", "ContentNode")
    n.id = "ch:" + ch.id
    n.title = safeStr(ch.name)
    n.description = safeStr(ch.current_show)
    n.shortDescriptionLine1 = safeStr(ch.name)
    if ch.current_show <> invalid and ch.current_show <> ""
        n.shortDescriptionLine2 = "Now: " + ch.current_show
    else
        n.shortDescriptionLine2 = "Live 24/7"
    end if
    art = ch.banner_url
    if art = invalid or art = "" then art = ch.thumbnail_url
    art = localCopy(safeStr(art), "ch_" + ch.id)
    n.HDPosterUrl = art
    n.FHDPosterUrl = art
    n.url = safeStr(ch.hls_output_url)
    n.streamFormat = "hls"
    n.live = true
    n.addFields({ kind: "live", itemId: ch.id, isMain: ch.is_main = true })
    return n
end function

' An on-demand video tile.
function videoNode(v as Object) as Object
    n = CreateObject("roSGNode", "ContentNode")
    n.id = "v:" + v.id
    n.title = safeStr(v.title)
    n.description = safeStr(v.description)
    n.shortDescriptionLine1 = safeStr(v.title)
    n.shortDescriptionLine2 = durationText(v.duration_seconds)
    n.HDPosterUrl = safeStr(v.thumbnail_url)
    n.FHDPosterUrl = safeStr(v.thumbnail_url)
    if v.duration_seconds <> invalid then n.length = v.duration_seconds
    n.addFields({ kind: "vod", itemId: v.id })
    return n
end function

' Only widescreen videos that Roku's own player can play.
function playable(v as Object) as Boolean
    if v = invalid then return false
    if v.youtube_video_id <> invalid and v.youtube_video_id <> "" then return false
    if v.is_vertical = true then return false
    if v.is_premium = true then return false
    ' Transit TV (vertical micro dramas) has its own app.
    if v.channel_slug <> invalid and v.channel_slug = TransitSlug() then return false
    return true
end function

function buildHome() as Dynamic
    root = CreateObject("roSGNode", "ContentNode")

    live = getJson("/api/channels?live=true")
    print "[itv] live channels: "; live <> invalid
    if live <> invalid and live.channels <> invalid
        row = CreateObject("roSGNode", "ContentNode")
        row.title = "Live TV"
        ' Main channel first, then the rest in channel-number order.
        for each ch in live.channels
            if ch.is_main = true and ch.hls_output_url <> invalid and ch.requires_premium <> true
                row.appendChild(channelNode(ch))
            end if
        end for
        for each ch in live.channels
            if ch.is_main <> true and ch.hls_output_url <> invalid and ch.requires_premium <> true and ch.is_feed <> true
                row.appendChild(channelNode(ch))
            end if
        end for
        if row.getChildCount() > 0 then root.appendChild(row)
    end if

    print "[itv] rows after live: "; root.getChildCount()
    data = getJson("/api/browse/by-channel?playable=native&shape=wide&limit=" + RowLimit().ToStr())
    ' Uploads that aren't on a channel yet: one "On Demand" row right after Live TV.
    if data <> invalid and data.unassigned <> invalid
        row = CreateObject("roSGNode", "ContentNode")
        row.title = "On Demand"
        for each v in data.unassigned
            if playable(v) then row.appendChild(videoNode(v))
        end for
        if row.getChildCount() > 0 then root.appendChild(row)
    end if
    if data <> invalid and data.channels <> invalid
        for each group in data.channels
            if group.channel.slug <> invalid and group.channel.slug = TransitSlug() then continue for
            row = CreateObject("roSGNode", "ContentNode")
            row.title = safeStr(group.channel.name)
            if group.items <> invalid
                for each v in group.items
                    if playable(v) then row.appendChild(videoNode(v))
                end for
            end if
            if row.getChildCount() > 0 then root.appendChild(row)
        end for
    end if

    print "[itv] total rows: "; root.getChildCount()
    if root.getChildCount() = 0 then return invalid
    return root
end function

function buildSearch(q as Dynamic) as Dynamic
    root = CreateObject("roSGNode", "ContentNode")
    if q = invalid or Len(q) < 2 then return root
    enc = CreateObject("roUrlTransfer").Escape(q)
    data = getJson("/api/browse/search?playable=native&q=" + enc)
    if data = invalid then return invalid
    row = CreateObject("roSGNode", "ContentNode")
    row.title = "Results"
    if data.items <> invalid
        for each v in data.items
            if playable(v) then row.appendChild(videoNode(v))
        end for
    end if
    root.appendChild(row)
    return root
end function

' Full details of one video, with its HLS address, ready to play.
function buildVideo(id as Dynamic) as Dynamic
    if id = invalid then return invalid
    data = getJson("/api/videos/" + id)
    if data = invalid then return invalid
    v = data
    if data.video <> invalid then v = data.video
    if v.hls_url = invalid or v.hls_url = "" then return invalid
    n = videoNode(v)
    n.url = v.hls_url
    n.streamFormat = "hls"
    return n
end function

' One live channel by id or slug (deep links).
function buildChannel(id as Dynamic) as Dynamic
    if id = invalid then return invalid
    live = getJson("/api/channels?live=true")
    if live = invalid or live.channels = invalid then return invalid
    for each ch in live.channels
        if (ch.id = id or ch.slug = id) and ch.hls_output_url <> invalid then return channelNode(ch)
    end for
    return invalid
end function

' ---------- helpers ----------

' Channel artwork is served from the main site, which Roku's image loader doesn't
' fetch reliably; download it here (roUrlTransfer works) and point the tile at tmp:.
function localCopy(url as String, name as String) as String
    if url = "" then return ""
    ext = ".jpg"
    if LCase(Right(url, 4)) = ".png" then ext = ".png"
    path = "tmp:/" + name + ext
    fs = CreateObject("roFileSystem")
    if fs.Exists(path) then return path
    http = CreateObject("roUrlTransfer")
    http.SetCertificatesFile("common:/certs/ca-bundle.crt")
    http.InitClientCertificates()
    http.SetUrl(url)
    if http.GetToFile(path) = 200 then return path
    return url
end function

function safeStr(s as Dynamic) as String
    if s = invalid then return ""
    if Type(s) = "roString" or Type(s) = "String" then return s
    return s.ToStr()
end function

function durationText(sec as Dynamic) as String
    if sec = invalid or sec <= 0 then return ""
    mins = Int(sec / 60)
    if mins < 60 then return mins.ToStr() + " min"
    h = Int(mins / 60)
    rest = mins - h * 60
    if rest = 0 then return h.ToStr() + " hr"
    return h.ToStr() + " hr " + rest.ToStr() + " min"
end function
