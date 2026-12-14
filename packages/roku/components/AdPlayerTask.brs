sub init()
    m.top.functionName = "playWithAds"
end sub

sub playWithAds()
    content = m.top.content
    video = m.top.video
    view = m.top.view
    if content = invalid or video = invalid or view = invalid
        m.top.result = "error"
        return
    end if

    raf = Roku_Ads()
    raf.enableAdMeasurements(true)
    raf.setContentId(content.itemId)
    raf.setContentGenre("General Variety")
    length = 0
    if content.length <> invalid then length = content.length
    if length > 0 then raf.setContentLength(length)

    ' ---- pre-roll ----
    if not runBreak(raf, view, content.itemId, "pre")
        m.top.result = "exited"
        return
    end if

    ' ---- the show ----
    port = CreateObject("roMessagePort")
    video.observeField("position", port)
    video.observeField("state", port)
    video.content = content
    video.visible = true
    video.setFocus(true)
    video.control = "play"

    midAt = -1
    if length >= MidrollMinSeconds() then midAt = Int(length / 2)
    midDone = false

    while true
        msg = Wait(0, port)
        if Type(msg) = "roSGNodeEvent"
            field = msg.getField()
            if field = "position"
                if not midDone and midAt > 0 and msg.getData() >= midAt
                    midDone = true
                    resumeAt = msg.getData()
                    video.control = "stop"
                    if not runBreak(raf, view, content.itemId, "mid")
                        exitPlayer(video, port)
                        m.top.result = "exited"
                        return
                    end if
                    video.seek = resumeAt
                    video.visible = true
                    video.setFocus(true)
                    video.control = "play"
                end if
            else if field = "state"
                s = msg.getData()
                if s = "finished"
                    exitPlayer(video, port)
                    m.top.result = "finished"
                    return
                else if s = "error"
                    exitPlayer(video, port)
                    m.top.result = "error"
                    return
                else if s = "stopped" and not video.visible
                    ' The viewer pressed Back (MainScene hides and stops the player).
                    exitPlayer(video, port)
                    m.top.result = "exited"
                    return
                end if
            end if
        end if
    end while
end sub

' Plays one ad break. Returns false if the viewer backed out of it.
function runBreak(raf as Object, view as Object, videoId as Dynamic, slot as String) as Boolean
    if Rnd(100) <= RokuBreakPercent()
        raf.setAdUrl() ' Roku's ad server (Roku's share of breaks)
    else
        url = ApiBase() + "/api/ads/vast?slot=" + slot
        if videoId <> invalid then url = url + "&videoId=" + videoId
        raf.setAdUrl(url)
    end if
    ads = raf.getAds()
    if ads = invalid or ads.Count() = 0 then return true
    return raf.showAds(ads, invalid, view)
end function

sub exitPlayer(video as Object, port as Object)
    ' Observers set with a port end with this task; nothing to undo here.
end sub
