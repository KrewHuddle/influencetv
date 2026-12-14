' Influence TV Network for Roku.
' Starts the SceneGraph app, passes deep-link arguments to the scene,
' and forwards deep links that arrive while the app is running (roInput).
sub Main(args as Dynamic)
    screen = CreateObject("roSGScreen")
    port = CreateObject("roMessagePort")
    screen.SetMessagePort(port)

    input = CreateObject("roInput")
    input.SetMessagePort(port)

    scene = screen.CreateScene("MainScene")
    screen.Show()

    if args <> invalid and args.contentId <> invalid and args.mediaType <> invalid
        scene.deepLink = { contentId: args.contentId, mediaType: args.mediaType }
    end if

    while true
        msg = Wait(0, port)
        msgType = Type(msg)
        if msgType = "roSGScreenEvent"
            if msg.IsScreenClosed() then return
        else if msgType = "roInputEvent"
            info = msg.GetInfo()
            if info <> invalid and info.contentId <> invalid and info.mediaType <> invalid
                scene.deepLink = { contentId: info.contentId, mediaType: info.mediaType }
            end if
        end if
    end while
end sub
