sub init()
    m.home = m.top.findNode("home")
    m.search = m.top.findNode("search")
    m.player = m.top.findNode("player")
    m.spinner = m.top.findNode("spinner")
    m.adLayer = m.top.findNode("adLayer")
    m.adTask = invalid
    m.spinner.poster.uri = "pkg:/images/spinner.png"
    m.spinner.poster.width = 96
    m.spinner.poster.height = 96

    m.launched = false
    m.returnTo = m.home

    m.home.observeField("selected", "onPick")
    m.home.observeField("searchRequested", "openSearch")
    m.search.observeField("selected", "onPick")
    m.search.observeField("query", "onQuery")
    m.player.observeField("state", "onPlayerState")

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
    ' Drop finished tasks.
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
    else if res.kind = "video" or res.kind = "channel"
        m.spinner.visible = false
        if res.ok and res.kind = "video"
            startWithAds(res.content)
        else if res.ok
            startPlayback(res.content)
        else
            showError("This video isn't available right now.")
        end if
    end if
end sub

' Roku certification: tell the system the app is ready, once.
sub launchComplete()
    if m.launched then return
    m.launched = true
    m.top.signalBeacon("AppLaunchComplete")
end sub

' ---------- navigation ----------

sub openSearch()
    m.home.visible = false
    m.search.visible = true
    m.search.setFocus(true)
    m.returnTo = m.search
end sub

sub closeSearch()
    m.search.visible = false
    m.home.visible = true
    m.home.setFocus(true)
    m.returnTo = m.home
end sub

sub onQuery()
    request({ kind: "search", query: m.search.query })
end sub

sub onPick(msg as Object)
    item = msg.getData()
    if item = invalid then return
    if item.kind = "live"
        startPlayback(item)
    else
        m.spinner.visible = true
        request({ kind: "video", id: item.itemId })
    end if
end sub

' ---------- player ----------

sub startPlayback(item as Object)
    if item = invalid or item.url = invalid or item.url = ""
        showError("This video isn't available right now.")
        return
    end if
    m.player.content = item
    m.player.visible = true
    m.player.setFocus(true)
    m.player.control = "play"
end sub

' On-demand shows play through AdPlayerTask (pre-roll, show, mid-roll).
sub startWithAds(item as Object)
    if item = invalid or item.url = invalid or item.url = ""
        showError("This video isn't available right now.")
        return
    end if
    if m.adTask <> invalid then m.adTask.control = "stop"
    m.player.visible = false
    m.adTask = CreateObject("roSGNode", "AdPlayerTask")
    m.adTask.video = m.player
    m.adTask.view = m.adLayer
    m.adTask.content = item
    m.adTask.observeField("result", "onAdTaskDone")
    m.adTask.control = "RUN"
    launchComplete()
end sub

sub onAdTaskDone()
    if m.adTask = invalid then return
    r = m.adTask.result
    m.adTask = invalid
    if m.player.visible then stopPlayback()
    m.returnTo.setFocus(true)
    if r = "error" then showError("Playback stopped. Please try again.")
end sub

sub stopPlayback()
    m.player.control = "stop"
    m.player.visible = false
    m.player.content = invalid
    m.returnTo.setFocus(true)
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
    m.returnTo.setFocus(true)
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
    else
        request({ kind: "video", id: dl.contentId })
    end if
end sub

' ---------- keys ----------

function onKeyEvent(key as String, press as Boolean) as Boolean
    if not press then return false
    if key = "back"
        if m.player.visible
            stopPlayback()
            return true
        else if m.search.visible
            closeSearch()
            return true
        end if
    end if
    return false
end function
