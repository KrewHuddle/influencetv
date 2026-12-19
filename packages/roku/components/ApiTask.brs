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
    else if kind = "search"
        result.content = buildSearch(req.query)
    else if kind = "video"
        result.content = buildVideo(req.id)
    else if kind = "channel"
        result.content = buildChannel(req.id)
    else if kind = "show"
        result.content = buildShow(req.id)
    else if kind = "channelPage"
        result.content = buildChannelPage(req.id, req.title)
    else if kind = "guide"
        result.guide = buildGuide(req.id)
        result.ok = result.guide <> invalid
    end if
    if result.content <> invalid then result.ok = true

    m.top.response = result
end sub

' ---------- HTTP ----------

function getJson(path as String) as Dynamic
    http = CreateObject("roUrlTransfer")
    http.SetCertificatesFile("common:/certs/ca-bundle.crt")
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
        print "[itv] HTTP "; msg.GetResponseCode(); " "; path
        return invalid
    end if
    body = ParseJson(msg.GetString())
    if body = invalid then return invalid
    if body.data = invalid then return invalid
    return body.data
end function

' ---------- tiles ----------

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
    num = 0
    if ch.number <> invalid then num = ch.number
    n.addFields({ kind: "live", itemId: ch.id, slug: safeStr(ch.slug), progress: 0.0, chNumber: num })
    return n
end function

' A Haggle TV event tile. Live with its channel: plays it. Otherwise it
' shows where to RSVP.
function eventNode(e as Object, ch as Dynamic) as Object
    if ch <> invalid
        n = channelNode(ch)
        n.id = "ev:" + e.id
        n.title = safeStr(e.title)
        n.shortDescriptionLine1 = safeStr(e.title)
        n.shortDescriptionLine2 = "Live event now"
        n.description = safeStr(e.tagline)
        if e.coverUrl <> invalid and e.coverUrl <> ""
            art = localCopy(safeStr(e.coverUrl), "ev_" + e.id)
            n.HDPosterUrl = art
            n.FHDPosterUrl = art
        end if
        return n
    end if
    n = CreateObject("roSGNode", "ContentNode")
    n.id = "ev:" + e.id
    n.title = safeStr(e.title)
    n.shortDescriptionLine1 = safeStr(e.title)
    whenText = eventWhenText(safeStr(e.startsAt))
    n.shortDescriptionLine2 = whenText
    who = ""
    if e.sellers <> invalid
        for each s in e.sellers
            if who <> "" then who = who + ", "
            who = who + safeStr(s.name)
        end for
    end if
    desc = safeStr(e.tagline)
    if who <> "" then desc = desc + " With " + who + "."
    n.description = desc + " RSVP free at influencetvnetwork.com/events/" + safeStr(e.slug)
    art = localCopy(safeStr(e.coverUrl), "ev_" + e.id)
    n.HDPosterUrl = art
    n.FHDPosterUrl = art
    n.addFields({ kind: "event", itemId: e.id, slug: safeStr(e.slug), progress: 0.0, whenText: whenText })
    return n
end function

' "Thu Jan 14  7:00 PM" in the Roku's own time zone.
function eventWhenText(iso as String) as String
    sec = isoSeconds(iso)
    if sec = 0 then return ""
    d = CreateObject("roDateTime")
    d.FromSeconds(sec)
    d.ToLocalTime()
    days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
    months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
    return days[d.GetDayOfWeek()] + " " + months[d.GetMonth() - 1] + " " + d.GetDayOfMonth().ToStr() + "  " + clockText(sec)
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
    n.addFields({ kind: "vod", itemId: v.id, slug: "", progress: ProgressFraction(v.id) })
    return n
end function

' A show (opens its page).
function showNode(s as Object, playableCount as Integer) as Object
    n = CreateObject("roSGNode", "ContentNode")
    n.id = "s:" + s.id
    n.title = safeStr(s.title)
    n.description = safeStr(s.description)
    n.shortDescriptionLine1 = safeStr(s.title)
    eps = " episodes"
    if playableCount = 1 then eps = " episode"
    n.shortDescriptionLine2 = playableCount.ToStr() + eps
    art = s.banner_url
    if art = invalid or art = "" then art = s.image_url
    if art = invalid or art = "" then art = s.poster_url
    art = localCopy(safeStr(art), "show_" + s.id)
    n.HDPosterUrl = art
    n.FHDPosterUrl = art
    n.addFields({ kind: "show", itemId: s.id, slug: safeStr(s.slug), progress: 0.0 })
    return n
end function

' An on-demand channel (opens its library).
function libraryNode(ch as Object, count as Integer) as Object
    n = CreateObject("roSGNode", "ContentNode")
    n.id = "lib:" + ch.id
    n.title = safeStr(ch.name)
    n.shortDescriptionLine1 = safeStr(ch.name)
    n.shortDescriptionLine2 = "Channel library"
    n.description = "Browse everything on " + safeStr(ch.name) + "."
    art = localCopy(safeStr(ch.thumbnail_url), "lib_" + ch.id)
    n.HDPosterUrl = art
    n.FHDPosterUrl = art
    n.addFields({ kind: "channel", itemId: ch.id, slug: safeStr(ch.slug), progress: 0.0 })
    return n
end function

' Only widescreen videos that Roku's own player can play, and not Transit TV.
function playable(v as Object) as Boolean
    if v = invalid then return false
    if v.youtube_video_id <> invalid and v.youtube_video_id <> "" then return false
    if v.is_vertical = true then return false
    if v.is_premium = true then return false
    if v.is_patron_exclusive = true then return false
    if v.channel_slug <> invalid and v.channel_slug = TransitSlug() then return false
    ' Network idents and transitions are for the live channel, not for browsing.
    if v.genre <> invalid and LCase(v.genre) = "branding" then return false
    return true
end function

function newRow(title as String, section = "" as String) as Object
    row = CreateObject("roSGNode", "ContentNode")
    row.title = title
    row.addFields({ section: section })
    return row
end function

sub addRow(root as Object, row as Object)
    if row.getChildCount() > 0 then root.appendChild(row)
end sub

' ---------- home ----------

function buildHome() as Dynamic
    root = CreateObject("roSGNode", "ContentNode")

    ' Live TV: main channel first, then the rest.
    live = getJson("/api/channels?live=true")
    row = newRow("Live TV", "live")
    if live <> invalid and live.channels <> invalid
        for each ch in live.channels
            if ch.is_main = true and ch.hls_output_url <> invalid and ch.requires_premium <> true then row.appendChild(channelNode(ch))
        end for
        for each ch in live.channels
            if ch.is_main <> true and ch.hls_output_url <> invalid and ch.requires_premium <> true and ch.is_feed <> true and ch.slug <> TransitSlug()
                row.appendChild(channelNode(ch))
            end if
        end for
    end if
    addRow(root, row)

    ' Haggle TV events (launch nights, showcases): watch live ones, RSVP to the
    ' next on a phone. Not essential: skipped if it fails.
    promo = getJson("/api/shop/home-promo")
    row = newRow("Haggle TV Events", "events")
    if promo <> invalid and promo.events <> invalid
        for each e in promo.events
            if e.phase = "live" or e.phase = "upcoming"
                liveCh = invalid
                if e.phase = "live" and live <> invalid and live.channels <> invalid
                    for each ch in live.channels
                        if ch.slug = e.channelSlug and ch.hls_output_url <> invalid then liveCh = ch
                    end for
                end if
                row.appendChild(eventNode(e, liveCh))
            end if
        end for
    end if
    addRow(root, row)

    ' Continue Watching (this Roku's own history).
    row = newRow("Continue Watching", "continue")
    for each p in ProgressList()
        n = CreateObject("roSGNode", "ContentNode")
        n.id = "v:" + p.id
        n.title = p.title
        n.shortDescriptionLine1 = p.title
        n.shortDescriptionLine2 = durationText(p.len - p.pos) + " left"
        n.HDPosterUrl = p.img
        n.FHDPosterUrl = p.img
        n.length = p.len
        n.addFields({ kind: "vod", itemId: p.id, slug: "", progress: p.pos / p.len })
        row.appendChild(n)
    end for
    addRow(root, row)

    ' New and Trending.
    for each pair in [["New on Influence TV", "new"], ["Trending", "trending"]]
        data = getJson("/api/browse?sort=" + pair[1] + "&playable=native&shape=wide&exclude_channel=" + TransitSlug() + "&limit=" + RowLimit().ToStr())
        row = newRow(pair[0], pair[1])
        if data <> invalid and data.items <> invalid
            for each v in data.items
                if playable(v) then row.appendChild(videoNode(v))
            end for
        end if
        addRow(root, row)
    end for

    ' Categories: shows grouped by genre (only shows with episodes Roku can play).
    shows = getJson("/api/shows?limit=50")
    if shows <> invalid
        list = shows
        if Type(shows) = "roAssociativeArray" and shows.shows <> invalid then list = shows.shows
        genres = []
        byGenre = {}
        for each s in list
            if s.channel_slug <> TransitSlug()
                count = playableEpisodeCount(s.slug)
                if count > 0
                    g = safeStr(s.genre)
                    if g = "" or g = "Influence QuickPlay" then g = "More Shows"
                    if byGenre[g] = invalid
                        byGenre[g] = newRow(g, "category")
                        genres.push(g)
                    end if
                    byGenre[g].appendChild(showNode(s, count))
                end if
            end if
        end for
        for each g in genres
            addRow(root, byGenre[g])
        end for
    end if

    ' Channels (open their libraries) and uploads that aren't on a channel yet.
    data = getJson("/api/browse/by-channel?playable=native&shape=wide&exclude_channel=" + TransitSlug() + "&limit=" + RowLimit().ToStr())
    if data <> invalid
        row = newRow("Channels", "channels")
        if data.channels <> invalid
            for each group in data.channels
                if group.channel.slug <> TransitSlug()
                    count = 0
                    if group.items <> invalid
                        for each v in group.items
                            if playable(v) then count = count + 1
                        end for
                    end if
                    if count > 0 then row.appendChild(libraryNode(group.channel, count))
                end if
            end for
        end if
        addRow(root, row)

        row = newRow("More to Watch", "more")
        if data.unassigned <> invalid
            for each v in data.unassigned
                if playable(v) then row.appendChild(videoNode(v))
            end for
        end if
        addRow(root, row)
    end if

    print "[itv] home rows: "; root.getChildCount()
    if root.getChildCount() = 0 then return invalid
    return root
end function

function playableEpisodeCount(slug as Dynamic) as Integer
    if slug = invalid then return 0
    data = getJson("/api/shows/" + slug)
    if data = invalid then return 0
    count = 0
    for each e in showEpisodes(data)
        if playable(e) then count = count + 1
    end for
    return count
end function

function showEpisodes(data as Object) as Object
    if data.episodes <> invalid then return data.episodes
    eps = []
    if data.seasons <> invalid
        for each se in data.seasons
            if se.episodes <> invalid then eps.append(se.episodes)
        end for
    end if
    return eps
end function

' ---------- pages ----------

' A show page: the show's details, with its playable episodes as children.
function buildShow(slug as Dynamic) as Dynamic
    if slug = invalid then return invalid
    data = getJson("/api/shows/" + slug)
    if data = invalid then return invalid
    s = data
    if data.show <> invalid then s = data.show
    page = CreateObject("roSGNode", "ContentNode")
    page.title = safeStr(s.title)
    page.description = safeStr(s.description)
    art = s.banner_url
    if art = invalid or art = "" then art = s.image_url
    if art = invalid or art = "" then art = s.poster_url
    page.HDPosterUrl = localCopy(safeStr(art), "show_" + safeStr(s.id))
    page.addFields({ kind: "show", slug: slug })
    n = 0
    for each e in showEpisodes(data)
        if playable(e)
            t = videoNode(e)
            if e.episode_number <> invalid then t.shortDescriptionLine2 = "Ep " + e.episode_number.ToStr() + "  " + durationText(e.duration_seconds)
            page.appendChild(t)
            n = n + 1
        end if
    end for
    return page
end function

' A channel's library: everything on it Roku can play.
function buildChannelPage(slug as Dynamic, title as Dynamic) as Dynamic
    if slug = invalid then return invalid
    data = getJson("/api/browse?channel=" + slug + "&playable=native&shape=wide&limit=60")
    if data = invalid then return invalid
    page = CreateObject("roSGNode", "ContentNode")
    page.title = safeStr(title)
    page.description = ""
    page.addFields({ kind: "channel", slug: slug })
    if data.items <> invalid
        for each v in data.items
            if playable(v) then page.appendChild(videoNode(v))
        end for
    end if
    return page
end function

function buildSearch(q as Dynamic) as Dynamic
    root = CreateObject("roSGNode", "ContentNode")
    if q = invalid or Len(q) < 2 then return root
    enc = CreateObject("roUrlTransfer").Escape(q)
    data = getJson("/api/browse/search?playable=native&exclude_channel=" + TransitSlug() + "&q=" + enc)
    if data = invalid then return invalid
    row = newRow("Results")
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

' Now / next on one channel: { now, next, nextAt } (titles; nextAt as "7:30 PM").
function buildGuide(slug as Dynamic) as Dynamic
    data = getJson("/api/channels/guide")
    if data = invalid or data.channels = invalid then return invalid
    now = CreateObject("roDateTime").AsSeconds()
    for each ch in data.channels
        if ch.slug = slug and ch.items <> invalid
            out = { now: "", next: "", nextAt: "" }
            for each it in ch.items
                st = isoSeconds(it.start_time)
                en = isoSeconds(it.end_time)
                if st <= now and en > now
                    out.now = safeStr(it.title)
                else if st > now and out.next = ""
                    out.next = safeStr(it.title)
                    out.nextAt = clockText(st)
                end if
            end for
            return out
        end if
    end for
    return invalid
end function

' ---------- helpers ----------

' Channel and show artwork is served from the main site, which Roku's image loader
' doesn't fetch reliably; download it here (roUrlTransfer works) and use tmp:.
function localCopy(url as String, name as String) as String
    if url = "" then return ""
    if Left(url, 30) = "https://cdn.influencetvnetwork" then return url
    ext = ".jpg"
    if LCase(Right(url, 4)) = ".png" then ext = ".png"
    path = "tmp:/" + name + ext
    fs = CreateObject("roFileSystem")
    if fs.Exists(path) then return path
    http = CreateObject("roUrlTransfer")
    http.SetCertificatesFile("common:/certs/ca-bundle.crt")
    http.SetUrl(url)
    if http.GetToFile(path) = 200 then return path
    return url
end function

function isoSeconds(s as Dynamic) as Integer
    if s = invalid then return 0
    d = CreateObject("roDateTime")
    d.FromISO8601String(s)
    return d.AsSeconds()
end function

function clockText(sec as Integer) as String
    d = CreateObject("roDateTime")
    d.FromSeconds(sec)
    d.ToLocalTime()
    h = d.GetHours()
    mi = d.GetMinutes()
    ampm = "AM"
    if h >= 12 then ampm = "PM"
    h12 = h mod 12
    if h12 = 0 then h12 = 12
    mm = mi.ToStr()
    if mi < 10 then mm = "0" + mm
    return h12.ToStr() + ":" + mm + " " + ampm
end function

function safeStr(s as Dynamic) as String
    if s = invalid then return ""
    if Type(s) = "roString" or Type(s) = "String" then return s
    return s.ToStr()
end function

function durationText(sec as Dynamic) as String
    if sec = invalid or sec <= 0 then return ""
    mins = Int(sec / 60)
    if mins < 1 then return "1 min"
    if mins < 60 then return mins.ToStr() + " min"
    h = Int(mins / 60)
    rest = mins - h * 60
    if rest = 0 then return h.ToStr() + " hr"
    return h.ToStr() + " hr " + rest.ToStr() + " min"
end function
