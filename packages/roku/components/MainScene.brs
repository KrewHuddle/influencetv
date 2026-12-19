sub init()
    m.home = m.top.findNode("home")
    m.search = m.top.findNode("search")
    m.detail = m.top.findNode("detail")
    m.player = m.top.findNode("player")
    m.spinner = m.top.findNode("spinner")
    m.adLayer = m.top.findNode("adLayer")
    m.liveInfo = m.top.findNode("liveInfo")
    m.liveInfoTimer = m.top.findNode("liveInfoTimer")
    m.upNext = m.top.findNode("upNext")
    m.upNextTimer = m.top.findNode("upNextTimer")
    m.spinner.poster.uri = "pkg:/images/spinner.png"
    m.spinner.poster.width = 96
    m.spinner.poster.height = 96

    m.adTask = invalid
    m.launched = false
    ' Screens on top of each other; Back pops. Home is always at the bottom.
    m.stack = [m.home]
    ' What's playing: { list, index } for Up Next, or invalid.
    m.queue = invalid
    m.liveItem = invalid

    m.home.observeField("selected", "onPick")
    m.home.observeField("searchRequested", "openSearch")
    m.search.observeField("selected", "onPick")
    m.search.observeField("query", "onQuery")
    m.detail.observeField("play", "onDetailPlay")
    m.player.observeField("state", "onPlayerState")
    m.liveInfoTimer.observeField("fire", "hideLiveInfo")
    m.upNextTimer.observeField("fire", "onUpNextTick")

    m.home.setFocus(true)
    request({ kind: "home" })
end sub

' ---------- API ----------

sub request(req as Object)
    t = CreateObject("roSGNode", "ApiTask")
    t.observeField("response", "onResponse")
    t.request = req
    t.control = "RUN"
    if m.tasks = invalid then m.tasks = []
    m.tasks.push(t)
end sub

sub onResponse(msg as Object)
    res = msg.getData()
    task = msg.getRoSGNode()
    keep = []
    for each t in m.tasks
        if not t.isSameNode(task) then keep.push(t)
    end for
    m.tasks = keep
    if res = invalid then return

    if res.kind = "home"
        m.home.content = res.content
        launchComplete()
    else if res.kind = "search"
        m.search.results = res.content
    else if res.kind = "video"
        m.spinner.visible = false
        if res.ok
            startWithAds(res.content, res.id)
        else
            showError("This video isn't available right now.")
        end if
    else if res.kind = "channel"
        m.spinner.visible = false
        if res.ok then startLive(res.content) else showError("This channel isn't available right now.")
    else if res.kind = "show" or res.kind = "channelPage"
        m.spinner.visible = false
        if res.ok
            m.detail.content = res.content
            pushScreen(m.detail)
        else
            showError("Couldn't open this right now. Please try again.")
        end if
    else if res.kind = "guide"
        if res.ok and m.liveItem <> invalid then fillLiveInfo(res.guide)
    end if
end sub

' Roku certification: tell the system the app is ready, once.
sub launchComplete()
    if m.launched then return
    m.launched = true
    m.top.signalBeacon("AppLaunchComplete")
end sub

' ---------- screens ----------

function topScreen() as Object
    return m.stack[m.stack.Count() - 1]
end function

sub pushScreen(screen as Object)
    if topScreen().isSameNode(screen)
        screen.setFocus(true)
        return
    end if
    topScreen().visible = false
    screen.visible = true
    m.stack.push(screen)
    screen.setFocus(true)
end sub

sub popScreen()
    if m.stack.Count() <= 1 then return
    s = m.stack.Pop()
    s.visible = false
    t = topScreen()
    t.visible = true
    t.setFocus(true)
    refreshHomeIfStale()
end sub

' After something was watched, Home's Continue Watching row is out of date.
sub refreshHomeIfStale()
    if m.homeStale = true and topScreen().isSameNode(m.home)
        m.homeStale = false
        request({ kind: "home" })
    end if
end sub

sub openSearch()
    pushScreen(m.search)
end sub

sub onQuery()
    request({ kind: "search", query: m.search.query })
end sub

' A tile was picked on Home or in Search.
sub onPick(msg as Object)
    item = msg.getData()
    if item = invalid then return
    if item.kind = "live"
        startLive(item)
    else if item.kind = "show"
        m.spinner.visible = true
        request({ kind: "show", id: item.slug })
    else if item.kind = "channel"
        m.spinner.visible = true
        request({ kind: "channelPage", id: item.slug, title: item.title })
    else if item.kind = "event"
        showError(item.title + ": " + item.whenText + ". " + item.description)
    else
        m.queue = invalid
        playVideo(item.itemId)
    end if
end sub

' Play from a show page or channel library (with Up Next).
sub onDetailPlay()
    p = m.detail.play
    if p = invalid then return
    m.queue = p
    playVideo(p.list.getChild(p.index).itemId)
end sub

sub playVideo(id as Dynamic)
    m.spinner.visible = true
    request({ kind: "video", id: id })
end sub

' ---------- live ----------

sub startLive(item as Object)
    if item = invalid or item.url = invalid or item.url = ""
        showError("This channel isn't available right now.")
        return
    end if
    m.queue = invalid
    m.liveItem = item
    m.player.content = item
    m.player.visible = true
    m.player.setFocus(true)
    m.player.control = "play"
    showLiveInfo()
end sub

sub showLiveInfo()
    if m.liveItem = invalid then return
    m.top.findNode("liveChannel").text = m.liveItem.title
    m.top.findNode("liveNow").text = "Now: " + m.liveItem.description
    m.top.findNode("liveNext").text = ""
    m.liveInfo.visible = true
    m.liveInfoTimer.control = "stop"
    m.liveInfoTimer.control = "start"
    request({ kind: "guide", id: m.liveItem.slug })
end sub

sub fillLiveInfo(g as Object)
    if g.now <> "" then m.top.findNode("liveNow").text = "Now: " + g.now
    if g.next <> ""
        m.top.findNode("liveNext").text = "Next at " + g.nextAt + ": " + g.next
    end if
end sub

sub hideLiveInfo()
    m.liveInfo.visible = false
end sub

' ---------- on demand ----------

' On-demand shows play through AdPlayerTask (pre-roll, show, mid-roll), resuming
' where this Roku left off.
sub startWithAds(item as Object, id as Dynamic)
    if item = invalid or item.url = invalid or item.url = ""
        showError("This video isn't available right now.")
        return
    end if
    if m.adTask <> invalid then m.adTask.control = "stop"
    m.liveItem = invalid
    m.liveInfo.visible = false
    m.player.visible = false
    m.adTask = CreateObject("roSGNode", "AdPlayerTask")
    m.adTask.video = m.player
    m.adTask.view = m.adLayer
    m.adTask.content = item
    m.adTask.startAt = ResumePosition(item.itemId)
    m.adTask.observeField("result", "onAdTaskDone")
    m.adTask.control = "RUN"
    launchComplete()
end sub

sub onAdTaskDone()
    if m.adTask = invalid then return
    r = m.adTask.result
    m.adTask = invalid
    m.homeStale = true
    if m.player.visible then stopPlayback()
    if r = "finished" and nextInQueue() <> invalid
        showUpNext()
        return
    end if
    topScreen().setFocus(true)
    refreshHomeIfStale()
    if r = "error" then showError("Playback stopped. Please try again.")
end sub

sub stopPlayback()
    m.player.control = "stop"
    m.player.visible = false
    m.player.content = invalid
    m.liveItem = invalid
    m.liveInfo.visible = false
    topScreen().setFocus(true)
end sub

sub onPlayerState()
    ' On-demand shows are handled by AdPlayerTask.
    if m.adTask <> invalid then return
    s = m.player.state
    if s = "playing"
        launchComplete()
    else if s = "finished"
        stopPlayback()
    else if s = "error"
        stopPlayback()
        showError("Playback stopped. Please try again.")
    end if
end sub

' ---------- up next ----------

function nextInQueue() as Dynamic
    if m.queue = invalid then return invalid
    i = m.queue.index + 1
    if i >= m.queue.list.getChildCount() then return invalid
    return m.queue.list.getChild(i)
end function

sub showUpNext()
    nxt = nextInQueue()
    m.top.findNode("upNextArt").uri = nxt.HDPosterUrl
    m.top.findNode("upNextTitle").text = nxt.title
    m.upNextLeft = 10
    m.top.findNode("upNextCount").text = "Starts in 10 seconds. OK to play now, Back to stop."
    m.upNext.visible = true
    m.upNext.setFocus(true)
    m.upNextTimer.control = "start"
end sub

sub onUpNextTick()
    m.upNextLeft = m.upNextLeft - 1
    if m.upNextLeft <= 0
        playUpNext()
    else
        m.top.findNode("upNextCount").text = "Starts in " + m.upNextLeft.ToStr() + " seconds. OK to play now, Back to stop."
    end if
end sub

sub playUpNext()
    m.upNextTimer.control = "stop"
    m.upNext.visible = false
    m.queue.index = m.queue.index + 1
    playVideo(m.queue.list.getChild(m.queue.index).itemId)
end sub

sub cancelUpNext()
    m.upNextTimer.control = "stop"
    m.upNext.visible = false
    m.queue = invalid
    topScreen().setFocus(true)
    refreshHomeIfStale()
end sub

' ---------- dialogs ----------

sub showError(text as String)
    m.spinner.visible = false
    d = CreateObject("roSGNode", "StandardMessageDialog")
    d.title = "Influence TV"
    d.message = [text]
    d.buttons = ["OK"]
    d.observeField("buttonSelected", "closeDialog")
    d.observeField("wasClosed", "closeDialog")
    m.top.dialog = d
end sub

sub closeDialog()
    if m.top.dialog <> invalid then m.top.dialog.close = true
    topScreen().setFocus(true)
end sub

' ---------- deep links ----------

sub onDeepLink()
    dl = m.top.deepLink
    if dl = invalid or dl.contentId = invalid then return
    if m.player.visible then stopPlayback()
    m.spinner.visible = true
    mt = LCase(dl.mediaType)
    if mt = "live" or mt = "tvspecial"
        request({ kind: "channel", id: dl.contentId })
    else if mt = "series"
        request({ kind: "show", id: dl.contentId })
    else
        m.queue = invalid
        request({ kind: "video", id: dl.contentId })
    end if
end sub

' ---------- keys ----------

function onKeyEvent(key as String, press as Boolean) as Boolean
    if not press then return false
    if m.upNext.visible
        if key = "OK" or key = "play"
            playUpNext()
        else if key = "back"
            cancelUpNext()
        end if
        return true
    end if
    if m.player.visible and m.liveItem <> invalid
        if key = "back"
            stopPlayback()
            return true
        end if
        ' Any other key on a live channel shows what's on now and next.
        showLiveInfo()
        return key = "options" or key = "up" or key = "down" or key = "OK"
    end if
    if key = "back"
        if m.player.visible
            stopPlayback()
            return true
        else if m.stack.Count() > 1
            popScreen()
            return true
        end if
    end if
    return false
end function
